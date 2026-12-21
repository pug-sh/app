import { type DescField, type DescMessage, getOption, isFieldSet, type MessageShape } from '@bufbuild/protobuf'
import { isReflectList, isReflectMessage, type Path, reflect } from '@bufbuild/protobuf/reflect'
import { createValidator, type Violation } from '@bufbuild/protovalidate'
import { field as fieldRules, RepeatedRulesSchema, StringRulesSchema } from '@/api/genproto/buf/validate/validate_pb'
import { EventFilterSchema, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  GetActivityFeedRequestSchema,
  GetEventExplorerRequestSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { FilterGroupSchema, InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { FilterGroupSchema as ProfileFilterGroupSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { validationRegistry } from '@/network/transport'

// The rules the transport checks every request against, read from the descriptors the backend publishes.
export const requestValidator = createValidator({ registry: validationRegistry })

// A list field's `repeated.max_items`, or undefined where the proto sets none.
export const maxItems = (field: DescField) => {
  const { type } = getOption(field, fieldRules)
  if (type.case !== 'repeated' || !isFieldSet(type.value, RepeatedRulesSchema.field.maxItems)) return undefined
  return Number(type.value.maxItems)
}

// A string field's `string.max_len`, or each item's for a list of strings; undefined where the proto sets none.
// The server counts characters (code points), not the UTF-16 units `.length` counts.
export const maxLength = (field: DescField) => {
  const rules = getOption(field, fieldRules)
  const { type } = rules.type.case === 'repeated' ? (rules.type.value.items ?? rules) : rules
  if (type.case !== 'string' || !isFieldSet(type.value, StringRulesSchema.field.maxLen)) return undefined
  return Number(type.value.maxLen)
}

// The limits the app stops at before the server refuses, read off the protos so no number is written twice.
export const QUERY_LIMITS = {
  events: maxItems(InsightQuerySpecSchema.field.events),
  filterGroups: maxItems(InsightQuerySpecSchema.field.filterGroups),
  groupFilters: maxItems(FilterGroupSchema.field.filters),
  eventFilters: maxItems(EventFilterSchema.field.filters),
  profileFilters: maxItems(ProfileFilterGroupSchema.field.filters),
  values: maxItems(PropertyFilterSchema.field.values),
  valueLength: maxLength(PropertyFilterSchema.field.value),
  propertyLength: maxLength(PropertyFilterSchema.field.property),
  explorerFilters: maxItems(GetEventExplorerRequestSchema.field.propertyFilters),
  explorerEvents: maxItems(GetEventExplorerRequestSchema.field.events),
  feedFilters: maxItems(GetActivityFeedRequestSchema.field.propertyFilters),
  feedEvents: maxItems(GetActivityFeedRequestSchema.field.events),
}

// The one limit no field option holds: it sits in the CEL rule `insight_query_spec.funnel_max_steps` on
// InsightQuerySpec. query-limits.test.ts runs the validator at 20 and 21, so the two can't drift apart.
export const FUNNEL_MAX_STEPS = 20

export const formatLimit = (limit: number) => limit.toLocaleString('en-US')

// Why an add control is off once its list is full.
export const limitReason = (max: number, noun: string) => `Up to ${formatLimit(max)} ${noun}`

// The reason an add control is off, or undefined while its list has room or no limit.
export const limitReached = (count: number, max: number | undefined, noun: string) => {
  if (max === undefined || count < max) return undefined
  return { reason: limitReason(max, noun) }
}

const chartEvents = (max: string) => `A chart can have at most ${max} events`
const FUNNEL_STEPS = `A funnel can have at most ${formatLimit(FUNNEL_MAX_STEPS)} steps`

// The most events a chart takes, what a person calls them, and the limit in words: a funnel's steps, or any
// other chart's events.
export const chartEventLimit = (funnel: boolean) => {
  if (funnel) return { max: FUNNEL_MAX_STEPS, noun: 'steps', sentence: FUNNEL_STEPS }
  const max = QUERY_LIMITS.events
  if (max === undefined) return undefined
  return { max, noun: 'events', sentence: chartEvents(formatLimit(max)) }
}

// The Insights page and the tile editor write their filters as one group, which a person reads as the chart's.
const groupFilters = (max: string, groups: number) => {
  if (groups > 1) return `A filter group can have at most ${max} filters`
  return `A chart can have at most ${max} filters`
}

const LIST_SENTENCES = new Map<DescField, (max: string, groups: number) => string>([
  [InsightQuerySpecSchema.field.events, chartEvents],
  [InsightQuerySpecSchema.field.filterGroups, max => `A chart can have at most ${max} filter groups`],
  [InsightQuerySpecSchema.field.breakdowns, max => `A chart can have at most ${max} breakdowns`],
  [FilterGroupSchema.field.filters, groupFilters],
  [EventFilterSchema.field.filters, max => `An event can have at most ${max} filters`],
  [PropertyFilterSchema.field.values, max => `A filter can have at most ${max} values`],
])

// What a capped string holds, read off its field's name: each one names a value, an event or a property.
const stringNoun = (field: DescField) => {
  if (field.name === 'value' || field.name === 'values') return 'A value'
  if (field.name === 'kind' || field.name === 'event_kind') return 'An event name'
  if (field.name === 'property' || field.name === 'property_key' || field.name.endsWith('_property')) {
    return 'A property name'
  }
  return undefined
}

const lastField = (path: Path) => path.findLast((item): item is DescField => item.kind === 'field')

// A broken limit in plain words, or undefined for a rule that is not a limit. `groups` is how many filter
// groups sit beside a group with too many filters.
export const limitSentence = (violation: Violation, groups = 1) => {
  if (violation.ruleId === 'insight_query_spec.funnel_max_steps') return FUNNEL_STEPS
  const field = lastField(violation.field)
  if (!field) return undefined
  if (violation.ruleId === 'repeated.max_items') {
    const max = maxItems(field)
    const sentence = LIST_SENTENCES.get(field)
    if (max === undefined || !sentence) return undefined
    return sentence(formatLimit(max), groups)
  }
  if (violation.ruleId === 'string.max_len') {
    const max = maxLength(field)
    const noun = stringNoun(field)
    if (max === undefined || !noun) return undefined
    return `${noun} can be at most ${formatLimit(max)} characters`
  }
  return undefined
}

// How many groups sit in the list holding the group a violation names, read off the message it was found in.
const groupsBeside = <Desc extends DescMessage>(schema: Desc, message: MessageShape<Desc>, path: Path) => {
  let node: unknown = reflect(schema, message)
  for (const item of path.slice(0, -2)) {
    if (item.kind === 'field' && isReflectMessage(node)) node = node.get(item)
    else if (item.kind === 'list_sub' && isReflectList(node)) node = node.get(item.index)
    else return 1
  }
  return isReflectList(node) ? node.size : 1
}

// The first limit a message breaks, in plain words, or undefined when it keeps to every limit. Other rules are
// left to the transport, which refuses the request and reports it.
export const limitViolation = <Desc extends DescMessage>(schema: Desc, message: MessageShape<Desc>) => {
  const result = requestValidator.validate(schema, message)
  if (result.kind !== 'invalid') return undefined
  for (const violation of result.violations) {
    let groups = 1
    if (lastField(violation.field) === FilterGroupSchema.field.filters) {
      groups = groupsBeside(schema, message, violation.field)
    }
    const sentence = limitSentence(violation, groups)
    if (sentence) return sentence
  }
  return undefined
}
