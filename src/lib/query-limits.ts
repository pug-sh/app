import {
  type DescField,
  type DescMessage,
  getOption,
  isFieldSet,
  isMessage,
  type MessageShape,
} from '@bufbuild/protobuf'
import { isReflectList, isReflectMessage, type ReflectMessage, reflect } from '@bufbuild/protobuf/reflect'
import { t } from '@lingui/core/macro'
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
import {
  EventQuerySchema,
  FilterGroupSchema,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionDayRangeSchema,
  UserFlowQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { FilterGroupSchema as ProfileFilterGroupSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { formatCount } from './intl'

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

// An int32 field's `lte`, or undefined where the proto sets none.
const maxNumber = (field: DescField) => {
  const { type } = rulesOf(field)
  if (type.case !== 'int32' || type.value.lessThan.case !== 'lte') return undefined
  return type.value.lessThan.value
}

// A duration field's `lte` in seconds, or undefined where the proto sets none.
const maxSeconds = (field: DescField) => {
  const { type } = rulesOf(field)
  if (type.case !== 'duration' || type.value.lessThan.case !== 'lte') return undefined
  return Number(type.value.lessThan.value.seconds)
}

// A double or int32 field's `gte` and `lte`. An end that the proto leaves open stays open.
const numberRange = (field: DescField) => {
  const { type } = rulesOf(field)
  const rules = type.case === 'double' || type.case === 'int32' ? type.value : undefined
  return {
    min: rules?.greaterThan.case === 'gte' ? rules.greaterThan.value : -Infinity,
    max: rules?.lessThan.case === 'lte' ? rules.lessThan.value : Infinity,
  }
}

// The strictest of the server's rules for a property's name. Ingest takes any name, so one this refuses is never
// offered.
const { type: propertyRules } = rulesOf(PropertyFilterSchema.field.property)
export const PROPERTY_NAME = new RegExp(propertyRules.case === 'string' ? propertyRules.value.pattern : '')

// The server's rule for an event's name. It takes no name as well, which means any event.
const { type: kindRules } = rulesOf(EventFilterSchema.field.kind)
export const EVENT_NAME = new RegExp(kindRules.case === 'string' ? kindRules.value.pattern : '')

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
  dayRanges: maxItems(InsightQuerySpecSchema.field.retentionDayRanges),
  lastDay: maxNumber(RetentionDayRangeSchema.field.lastDay),
  splitValues: maxNumber(InsightQuerySpecSchema.field.breakdownLimit),
  flowReach: maxSeconds(UserFlowQuerySchema.field.within),
  flowLeftOut: maxItems(UserFlowQuerySchema.field.leaveOut),
  flowStepLength: maxLength(UserFlowQuerySchema.field.leaveOut),
}

// Ingest takes any property's name. A query refuses one that is too long or has a space in it.
export const isQueryable = (property: string) =>
  PROPERTY_NAME.test(property) && property.length <= (QUERY_LIMITS.propertyLength ?? Infinity)

export const PERCENTILE_RANGE = numberRange(EventQuerySchema.field.percentile)

// The limits no field option holds: they sit in three CEL rules on InsightQuerySpec, `insight_query_spec.funnel_max_steps`,
// `insight_query_spec.user_flow_max_hops_range` and `insight_query_spec.breakdown_step_before_last`. query-limits.test.ts
// runs the validator at each of them and one past it, so they can't drift apart.
export const FUNNEL_MAX_STEPS = 20
export const FLOW_MAX_HOPS = 10

/** Whether a funnel is split by what people had at its last step. Nothing comes after that one to compare. */
export const splitsByLastStep = ({ insightType, events, breakdowns, breakdownStep }: InsightQuerySpec) =>
  insightType === InsightType.FUNNEL && breakdowns.length > 0 && breakdownStep > 1 && breakdownStep >= events.length

export const formatLimit = formatCount

type Limited = 'events' | 'filters' | 'steps'

// Why an add control is off once its list is full.
export const limitReason = (max: number, noun: Limited) => {
  const most = formatLimit(max)
  if (noun === 'events') return t`Up to ${most} events`
  return noun === 'filters' ? t`Up to ${most} filters` : t`Up to ${most} steps`
}

// The reason an add control is off, or undefined while its list has room or no limit.
export const limitReached = (count: number, max: number | undefined, noun: Limited) => {
  if (max === undefined || count < max) return undefined
  return { reason: limitReason(max, noun) }
}

const chartEvents = (max: string) => t`A chart can have at most ${max} events`
const funnelSteps = () => t`A funnel can have at most ${FUNNEL_MAX_STEPS} steps`

// The most events a chart takes, what a person calls them, and the limit in words: a funnel's steps, or any
// other chart's events.
export const chartEventLimit = (funnel: boolean) => {
  if (funnel) return { max: FUNNEL_MAX_STEPS, noun: 'steps' as const, sentence: funnelSteps() }
  const max = QUERY_LIMITS.events
  if (max === undefined) return undefined
  return { max, noun: 'events' as const, sentence: chartEvents(formatLimit(max)) }
}

// The Insights page writes its filters as one group, which a person reads as the chart's.
const groupFilters = (max: string, groups: number) => {
  if (groups > 1) return t`A filter group can have at most ${max} filters`
  return t`A chart can have at most ${max} filters`
}

const LIST_SENTENCES = new Map<DescField, (max: string, groups: number) => string>([
  [InsightQuerySpecSchema.field.events, chartEvents],
  [InsightQuerySpecSchema.field.filterGroups, max => t`A chart can have at most ${max} filter groups`],
  [InsightQuerySpecSchema.field.breakdowns, max => t`A chart can have at most ${max} breakdowns`],
  [FilterGroupSchema.field.filters, groupFilters],
  [EventFilterSchema.field.filters, max => t`An event can have at most ${max} filters`],
  [PropertyFilterSchema.field.values, max => t`A filter can have at most ${max} values`],
])

// How long a capped string can be, by what its field's name says it holds. Undefined for a formula's name and
// expression, whose inputs stop at the limit.
const lengthSentence = (field: DescField, max: string) => {
  if (field.name === 'value' || field.name === 'values') return t`A value can be at most ${max} characters`
  if (field.name === 'kind' || field.name === 'event_kind') return t`An event name can be at most ${max} characters`
  if (/^property(_key)?$|_propert(y|ies)$/.test(field.name)) {
    return t`A property name can be at most ${max} characters`
  }
  return undefined
}

// Fields in order, then the funnel's steps, as the rules engine lists them. `siblings` is how many items the list
// holding the message has.
function* brokenLimits(message: ReflectMessage, siblings = 1): Generator<string, undefined> {
  for (const field of message.fields) {
    if (!message.isSet(field)) continue
    const value = message.get(field)
    const items = isReflectList(value) ? [...value] : [value]
    const most = maxItems(field) ?? Infinity
    const sentence = LIST_SENTENCES.get(field)
    if (sentence && items.length > most) yield sentence(formatLimit(most), siblings)
    const longest = maxLength(field) ?? Infinity
    for (const item of items) {
      if (isReflectMessage(item)) yield* brokenLimits(item, items.length)
      if (typeof item === 'string' && [...item].length > longest) {
        const tooLong = lengthSentence(field, formatLimit(longest))
        if (tooLong) yield tooLong
      }
    }
  }
  const spec = message.message
  if (!isMessage(spec, InsightQuerySpecSchema) || spec.insightType !== InsightType.FUNNEL) return
  if (spec.events.length > FUNNEL_MAX_STEPS) yield funnelSteps()
  if (splitsByLastStep(spec)) yield t`Nothing comes after the last step to compare`
}

// The first limit a message breaks, in plain words, or undefined when it keeps to every limit. The Overview's charts ask
// this before they run, so it reads the fields' options itself: the rules engine is slow to start.
export const limitViolation = <Desc extends DescMessage>(schema: Desc, message: MessageShape<Desc>) =>
  brokenLimits(reflect(schema, message)).next().value

const keepsRules = (field: DescField, value: unknown): boolean => {
  if (isReflectMessage(value)) return keepsFieldRules(value)
  if (isReflectList(value)) {
    return value.size <= (maxItems(field) ?? Infinity) && [...value].every(item => keepsRules(field, item))
  }
  if (typeof value === 'string') return [...value].length <= (maxLength(field) ?? Infinity)
  if (typeof value !== 'number') return true
  const { type } = rulesOf(field)
  if (type.case === 'enum' && type.value.definedOnly) return !!field.enum?.values.some(({ number }) => number === value)
  const { min, max } = numberRange(field)
  return value >= min && value <= max && (type.case !== 'double' || !type.value.finite || Number.isFinite(value))
}

/**
 * Whether every field of a message keeps to the server's own rules for it, as far as these know them. An address is read
 * before the rules engine is there. What the server asks of a message as a whole is left to the caller.
 */
export const keepsFieldRules = (message: ReflectMessage): boolean =>
  message.fields.every(field =>
    message.isSet(field) ? keepsRules(field, message.get(field)) : !rulesOf(field).required,
  )
