import {
  type DescField,
  type DescMessage,
  getOption,
  isFieldSet,
  isMessage,
  type MessageShape,
} from '@bufbuild/protobuf'
import { isReflectList, isReflectMessage, type ReflectMessage, reflect } from '@bufbuild/protobuf/reflect'
import type { Violation } from '@bufbuild/protovalidate'
import {
  type FieldRules,
  field as fieldRules,
  RepeatedRulesSchema,
  StringRulesSchema,
} from '@/api/genproto/buf/validate/validate_pb'
import { EventFilterSchema, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  GetActivityFeedRequestSchema,
  GetEventExplorerRequestSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { FilterGroupSchema, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { FilterGroupSchema as ProfileFilterGroupSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'

// Kept, because getOption decodes a field's rules again on every call.
const decoded = new Map<DescField, FieldRules>()
const rulesOf = (field: DescField) => {
  const rules = decoded.get(field) ?? getOption(field, fieldRules)
  decoded.set(field, rules)
  return rules
}

// A list field's `repeated.max_items`, or undefined where the proto sets none.
export const maxItems = (field: DescField) => {
  const { type } = rulesOf(field)
  if (type.case !== 'repeated' || !isFieldSet(type.value, RepeatedRulesSchema.field.maxItems)) return undefined
  return Number(type.value.maxItems)
}

// A string field's `string.max_len`, or each item's for a list of strings; undefined where the proto sets none.
// The server counts characters (code points), not the UTF-16 units `.length` counts.
export const maxLength = (field: DescField) => {
  const rules = rulesOf(field)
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

// The Insights page writes its filters as one group, which a person reads as the chart's.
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

// `groups` is how many filter groups sit beside a group with too many filters.
const listSentence = (field: DescField, groups = 1) => {
  const max = maxItems(field)
  const sentence = LIST_SENTENCES.get(field)
  if (max === undefined || !sentence) return undefined
  return sentence(formatLimit(max), groups)
}

const lengthSentence = (field: DescField) => {
  const max = maxLength(field)
  const noun = stringNoun(field)
  if (max === undefined || !noun) return undefined
  return `${noun} can be at most ${formatLimit(max)} characters`
}

// A broken limit in plain words, or undefined for a rule that is not a limit.
export const limitSentence = (violation: Violation) => {
  const field = violation.field.findLast((item): item is DescField => item.kind === 'field')
  if (field && violation.ruleId === 'repeated.max_items') return listSentence(field)
  if (field && violation.ruleId === 'string.max_len') return lengthSentence(field)
  return undefined
}

// In the order the request check reports them. `siblings` is how many items the list holding the message has.
function* brokenLimits(message: ReflectMessage, siblings = 1): Generator<string | undefined> {
  for (const field of message.fields) {
    if (!message.isSet(field)) continue
    const value = message.get(field)
    const items = isReflectList(value) ? [...value] : [value]
    if (items.length > (maxItems(field) ?? Infinity)) yield listSentence(field, siblings)
    for (const item of items) {
      if (isReflectMessage(item)) yield* brokenLimits(item, items.length)
      if (typeof item === 'string' && [...item].length > (maxLength(field) ?? Infinity)) yield lengthSentence(field)
    }
  }
  const spec = message.message
  if (!isMessage(spec, InsightQuerySpecSchema) || spec.insightType !== InsightType.FUNNEL) return
  if (spec.events.length > FUNNEL_MAX_STEPS) yield FUNNEL_STEPS
}

// The first limit a message breaks, in plain words, or undefined when it keeps to every limit. Every chart asks this
// before it runs, so it reads the numbers off the fields: the rules engine is slow to start. The rest is the server's.
export const limitViolation = <Desc extends DescMessage>(schema: Desc, message: MessageShape<Desc>) => {
  for (const sentence of brokenLimits(reflect(schema, message))) if (sentence) return sentence
  return undefined
}
