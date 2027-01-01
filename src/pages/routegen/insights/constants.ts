import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import {
  AggregationType,
  type EventQuery,
  Granularity,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import { chartEventLimit, formatLimit, limitReason, PERCENTILE_RANGE } from '@/lib/query-limits'
import type { PathForm } from './user-flow'

const translated = <Value>(options: readonly { label: MessageDescriptor; value: Value }[]) =>
  options.map(({ label, value }) => ({ label: i18n._(label), value }))

const GRANULARITIES = [
  { label: msg`Hour`, value: Granularity.HOUR },
  { label: msg`Day`, value: Granularity.DAY },
  { label: msg`Week`, value: Granularity.WEEK },
  { label: msg`Month`, value: Granularity.MONTH },
] as const

export const granularities = () => translated(GRANULARITIES)

export const GRANULARITY_VALUES = GRANULARITIES.map(x => x.value) as Granularity[]

export const MEDIAN = 50
const FIRST_PERCENTILE = 90

type Measure = {
  label: MessageDescriptor
  aggregation: AggregationType
  // Which one, for a percentile.
  percentile?: number
  // What it is worked out of, for one that isn't a count of events or people.
  reads?: 'numbers' | 'anything'
  hint?: MessageDescriptor
  // Rankings and maps don't have it.
  trendsOnly?: boolean
}

// Every measure of an event, in the order that menus list them. An address can hold these and no other.
const MEASURES: readonly Measure[] = [
  { label: msg`Total events`, aggregation: AggregationType.TOTAL },
  { label: msg`Unique users`, aggregation: AggregationType.UNIQUE_USERS },
  { label: msg`Avg per user`, aggregation: AggregationType.PER_USER_AVG },
  { label: msg`Sum`, aggregation: AggregationType.SUM, reads: 'numbers' },
  { label: msg`Average`, aggregation: AggregationType.AVG, reads: 'numbers' },
  {
    label: msg`Average without extremes`,
    aggregation: AggregationType.TRIMMED_AVG,
    reads: 'numbers',
    hint: msg`Leaves out the lowest and highest 5%`,
    trendsOnly: true,
  },
  {
    label: msg`Median`,
    aggregation: AggregationType.PERCENTILE,
    percentile: MEDIAN,
    reads: 'numbers',
    trendsOnly: true,
  },
  {
    label: msg`Percentile`,
    aggregation: AggregationType.PERCENTILE,
    percentile: FIRST_PERCENTILE,
    reads: 'numbers',
    trendsOnly: true,
  },
  { label: msg`Min`, aggregation: AggregationType.MIN, reads: 'numbers' },
  { label: msg`Max`, aggregation: AggregationType.MAX, reads: 'numbers' },
  { label: msg`Most common value`, aggregation: AggregationType.MODE, reads: 'numbers', trendsOnly: true },
  { label: msg`Different values`, aggregation: AggregationType.DISTINCT, reads: 'anything', trendsOnly: true },
  {
    label: msg`Standard deviation`,
    aggregation: AggregationType.STDDEV,
    reads: 'numbers',
    hint: msg`How far values usually are from the average`,
    trendsOnly: true,
  },
]

export const trendMeasures = () =>
  MEASURES.map(({ label, hint, ...measure }) => ({
    ...measure,
    label: i18n._(label),
    hint: hint && i18n._(hint),
    group: measure.reads ? t`Of a property` : t`Events and people`,
  }))

const RANKED = MEASURES.filter(({ trendsOnly }) => !trendsOnly).map(({ label, aggregation: value }) => ({
  label,
  value,
}))

/** What a ranking and a map can go by. */
export const aggregations = () => translated(RANKED)

export const AGGREGATION_VALUES = RANKED.map(({ value }) => value)

export const TREND_AGGREGATIONS: ReadonlySet<unknown> = new Set(MEASURES.map(({ aggregation }) => aggregation))

/** Those worked out of a property, without which they say nothing. */
export const PROPERTY_AGGREGATIONS = new Set(
  MEASURES.filter(({ reads }) => reads).map(({ aggregation }) => aggregation),
)

export const isPercentile = (value: number | undefined): value is number =>
  value !== undefined && value >= PERCENTILE_RANGE.min && value <= PERCENTILE_RANGE.max

/** The number that goes with a measure. Only a percentile has one: the server refuses it beside any other. */
export const percentileOf = (aggregation: AggregationType | undefined, percentile: number | undefined) => {
  if (aggregation !== AggregationType.PERCENTILE) return undefined
  return isPercentile(percentile) ? percentile : FIRST_PERCENTILE
}

/** What a query measures, as a category for our own analytics: never which other percentile, nor of what. */
export const measureKinds = (events: readonly Pick<EventQuery, 'aggregation' | 'percentile'>[]) => {
  const kinds = events.map(({ aggregation, percentile }) => {
    if (aggregation !== AggregationType.PERCENTILE) return AggregationType[aggregation].toLowerCase()
    return percentile === MEDIAN ? 'median' : 'other_percentile'
  })
  return [...new Set(kinds)].sort().join(',')
}

export type RetentionChoice = { aggregation: AggregationType; retentionMeasure?: RetentionMeasure }

const { PER_PERSON, PER_CONVERTED_PERSON, TOTAL, RETURN_ON_SPEND, CAME_BACK_ON_OR_AFTER } = RetentionMeasure

/** The measures that add the second event up, which its row keeps. */
export const ADDED_UP: ReadonlySet<unknown> = new Set([PER_PERSON, PER_CONVERTED_PERSON, TOTAL, RETURN_ON_SPEND])

// What Retention can say of its second event. Where it adds one up, the server takes no other aggregation.
const RETENTION_MEASURES: readonly (RetentionChoice & { label: MessageDescriptor })[] = [
  { label: msg`Came back`, aggregation: AggregationType.TOTAL },
  { label: msg`Came back on or after`, aggregation: AggregationType.TOTAL, retentionMeasure: CAME_BACK_ON_OR_AFTER },
  { label: msg`Sum per person`, aggregation: AggregationType.SUM, retentionMeasure: PER_PERSON },
  { label: msg`Sum per person who did it`, aggregation: AggregationType.SUM, retentionMeasure: PER_CONVERTED_PERSON },
  { label: msg`Sum divided by another event`, aggregation: AggregationType.SUM, retentionMeasure: RETURN_ON_SPEND },
  { label: msg`Times per person`, aggregation: AggregationType.TOTAL, retentionMeasure: PER_PERSON },
  {
    label: msg`Times per person who did it`,
    aggregation: AggregationType.TOTAL,
    retentionMeasure: PER_CONVERTED_PERSON,
  },
  { label: msg`Share of people so far`, aggregation: AggregationType.UNIQUE_USERS, retentionMeasure: PER_PERSON },
  { label: msg`Sum`, aggregation: AggregationType.SUM, retentionMeasure: TOTAL },
  { label: msg`Total events`, aggregation: AggregationType.TOTAL, retentionMeasure: TOTAL },
  { label: msg`Number of people`, aggregation: AggregationType.UNIQUE_USERS, retentionMeasure: TOTAL },
]

export const retentionMeasures = () => RETENTION_MEASURES.map(measure => ({ ...measure, label: i18n._(measure.label) }))

const HOW_OFTEN_MEASURES = [
  { label: msg`Times per person`, value: AggregationType.TOTAL },
  { label: msg`Sum per person`, value: AggregationType.SUM },
] as const

export const howOftenMeasures = () => translated(HOW_OFTEN_MEASURES)

// An aggregation of a property is "incomplete" until one is chosen. Shared by the Insights page and the
// dashboard tile editor/renderer so the check can't drift between them.
export const isIncompleteNumericAggregation = (aggregation?: AggregationType, aggregationProperty?: string) =>
  PROPERTY_AGGREGATIONS.has(aggregation ?? AggregationType.TOTAL) && !(aggregationProperty ?? '').trim()

const INSIGHT_TYPES = [
  { label: msg`Trends`, value: InsightType.TRENDS },
  { label: msg`Sessions`, value: InsightType.SESSION_STATS },
  { label: msg`Funnel`, value: InsightType.FUNNEL },
  { label: msg`Retention`, value: InsightType.RETENTION },
  { label: msg`New and lost`, value: InsightType.NEW_AND_LOST },
  { label: msg`How often`, value: InsightType.HOW_OFTEN },
  { label: msg`User flow`, value: InsightType.USER_FLOW },
  { label: msg`Top K`, value: InsightType.TOP_K },
  { label: msg`Map`, value: InsightType.MAP },
] as const

export const insightTypes = () => translated(INSIGHT_TYPES)

export const INSIGHT_TYPE_VALUES = INSIGHT_TYPES.map(x => x.value) as InsightType[]

// What a chart is called where its type has no menu beside it. The hours of a week are a view there, not a type.
export const insightName = (insightType: InsightType) => {
  if (insightType === InsightType.WEEKDAY_HOUR) return t`Weekday and hour`
  return insightTypes().find(({ value }) => value === insightType)?.label ?? t`Insight`
}

const TAKES_ONE_EVENT = new Set([
  InsightType.SESSION_STATS,
  InsightType.HOW_OFTEN,
  InsightType.NEW_AND_LOST,
  InsightType.WEEKDAY_HOUR,
  InsightType.TOP_K,
  InsightType.MAP,
])

// Retention takes 2 events (cohort + return), sessions, how often, new and lost and the hours of a week 1, and so do
// top-k and map (the optional scope event): their shape, not a limit, so their "+ Event" just goes once full. Every
// other chart is held to the server's limit, and says so.
export const eventShapeCap = (insightType: InsightType) => {
  if (insightType === InsightType.RETENTION) return 2
  return TAKES_ONE_EVENT.has(insightType) ? 1 : undefined
}

const eventLimit = (insightType: InsightType) => {
  if (eventShapeCap(insightType) !== undefined) return undefined
  return chartEventLimit(insightType === InsightType.FUNNEL)
}

// Max event entries an insight type accepts. Single source of truth for the maxEvents UI cap and the
// truncation when the type is switched.
export const eventEntryCap = (insightType: InsightType) => eventShapeCap(insightType) ?? eventLimit(insightType)?.max

// Why "+ Event" is off at the cap, for a chart held to a limit.
export const eventCapReason = (insightType: InsightType) => {
  const limit = eventLimit(insightType)
  if (!limit) return undefined
  return limitReason(limit.max, limit.noun)
}

// What a truncation says when a chart opens on, or switches to, more events than its limit.
export const eventCapNotice = (insightType: InsightType) => {
  const limit = eventLimit(insightType)
  if (!limit) return undefined
  const { sentence } = limit
  const kept = formatLimit(limit.max)
  return t`${sentence}. Kept the first ${kept}.`
}

// Every member here but two is a chart of a trend's lines that `renderChart` can draw. 'sunburst' is of a trend too, whose
// answer has nested totals in place of lines, so content.tsx draws it before that. 'weekday-hour' is a view in the menu
// alone: its question is another one, and so is its insight type (see weekday-hour-view.ts). There is deliberately no
// 'sankey': content.tsx routes a user-flow chart on its insight type or result case, before the
// chart switch is reached, so a member for them would be a value that switch has no branch for,
// which is exactly how a trends tile set to Sankey ended up silently drawing bars.
// DashboardTileViewMode.SANKEY still exists for persistence; it maps to the default here.
export type ViewMode =
  'line' | 'area' | 'bar-grouped' | 'bar-stacked' | 'pie' | 'treemap' | 'sunburst' | 'table' | 'weekday-hour'

export const viewModes = (ofSessions: boolean): { label: string; value: ViewMode }[] => [
  { label: t`Line`, value: 'line' },
  { label: t`Area`, value: 'area' },
  { label: t`Bar (grouped)`, value: 'bar-grouped' },
  { label: t`Bar (stacked)`, value: 'bar-stacked' },
  { label: t`Pie`, value: 'pie' },
  { label: t`Treemap`, value: 'treemap' },
  { label: t`Sunburst`, value: 'sunburst' },
  { label: t`Table`, value: 'table' },
  // The server has no such answer for sessions.
  ...(ofSessions ? EMPTY_ARRAY : [{ label: t`Weekday and hour`, value: 'weekday-hour' as const }]),
]

export const viewShowsRangeValues = (mode: ViewMode) => mode === 'pie' || mode === 'treemap' || mode === 'sunburst'

// Whether a view draws its trends over time, as the only charts with notes do.
export const viewDrawsNotes = (mode: ViewMode) =>
  !viewShowsRangeValues(mode) && mode !== 'table' && mode !== 'weekday-hour'

export const EMPTY_RESULT = { case: undefined, value: undefined } as const
export const EMPTY_ARRAY: never[] = []

const flowDescription = (form: PathForm) => {
  if (form === 'after') return t`See what people did after an event`
  if (form === 'before') return t`See what led people to an event`
  if (form === 'between') return t`See what people did between two events`
  return t`Explore how sessions move between events`
}

export const getPageDescription = (insightType: InsightType, form: PathForm) => {
  if (insightType === InsightType.TRENDS) return t`Analyze event trends`
  if (insightType === InsightType.SESSION_STATS) return t`Analyze sessions over time`
  if (insightType === InsightType.WEEKDAY_HOUR) return t`See which hours of the week are busy`
  if (insightType === InsightType.RETENTION) return t`Analyze retention over time`
  if (insightType === InsightType.NEW_AND_LOST) return t`See who is new, who stays and who leaves`
  if (insightType === InsightType.HOW_OFTEN) return t`See how many times people do an event`
  if (insightType === InsightType.USER_FLOW) return flowDescription(form)
  if (insightType === InsightType.TOP_K) return t`Rank top events, property values, or users`
  if (insightType === InsightType.MAP) return t`See where in the world your traffic comes from`
  return t`Analyze step-by-step conversion`
}
