import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import {
  AggregationType,
  Granularity,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import { chartEventLimit, formatLimit, limitReason } from '@/lib/query-limits'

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

const AGGREGATIONS = [
  { label: msg`Total events`, value: AggregationType.TOTAL },
  { label: msg`Unique users`, value: AggregationType.UNIQUE_USERS },
  { label: msg`Avg per user`, value: AggregationType.PER_USER_AVG },
  { label: msg`Sum`, value: AggregationType.SUM },
  { label: msg`Average`, value: AggregationType.AVG },
  { label: msg`Min`, value: AggregationType.MIN },
  { label: msg`Max`, value: AggregationType.MAX },
] as const

export const aggregations = () => translated(AGGREGATIONS)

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

export const AGGREGATION_VALUES = AGGREGATIONS.map(x => x.value) as AggregationType[]

export const NUMERIC_AGGREGATIONS = new Set([
  AggregationType.SUM,
  AggregationType.AVG,
  AggregationType.MIN,
  AggregationType.MAX,
])

// A numeric aggregation (Sum/Avg/Min/Max) needs a property to resolve against;
// it's "incomplete" until one is chosen. Shared by the Insights page and the
// dashboard tile editor/renderer so the check can't drift between them.
export const isIncompleteNumericAggregation = (aggregation?: AggregationType, aggregationProperty?: string) =>
  NUMERIC_AGGREGATIONS.has(aggregation ?? AggregationType.TOTAL) && !(aggregationProperty ?? '').trim()

const INSIGHT_TYPES = [
  { label: msg`Trends`, value: InsightType.TRENDS },
  { label: msg`Sessions`, value: InsightType.SESSION_STATS },
  { label: msg`Funnel`, value: InsightType.FUNNEL },
  { label: msg`Retention`, value: InsightType.RETENTION },
  { label: msg`User flow`, value: InsightType.USER_FLOW },
  { label: msg`Top K`, value: InsightType.TOP_K },
  { label: msg`Map`, value: InsightType.MAP },
] as const

export const insightTypes = () => translated(INSIGHT_TYPES)

export const INSIGHT_TYPE_VALUES = INSIGHT_TYPES.map(x => x.value) as InsightType[]

const TAKES_ONE_EVENT = new Set([InsightType.SESSION_STATS, InsightType.TOP_K, InsightType.MAP])

// Retention takes 2 events (cohort + return), sessions, top-k and map 1 (the optional scope event): their shape, not a
// limit, so their "+ Event" just goes once full. Every other chart is held to the server's limit, and says so.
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

// Every member here is a trends chart that `renderChart` can draw. There is deliberately no
// 'sankey': content.tsx routes a user-flow chart on its insight type or result case, before the
// chart switch is reached, so a member for them would be a value that switch has no branch for,
// which is exactly how a trends tile set to Sankey ended up silently drawing bars.
// DashboardTileViewMode.SANKEY still exists for persistence; it maps to the default here.
export type ViewMode = 'line' | 'area' | 'bar-grouped' | 'bar-stacked' | 'pie' | 'table'

export const viewModes = (): { label: string; value: ViewMode }[] => [
  { label: t`Line`, value: 'line' },
  { label: t`Area`, value: 'area' },
  { label: t`Bar (grouped)`, value: 'bar-grouped' },
  { label: t`Bar (stacked)`, value: 'bar-stacked' },
  { label: t`Pie`, value: 'pie' },
  { label: t`Table`, value: 'table' },
]

// Whether a view draws its trends over time, as the only charts with notes do.
export const viewDrawsNotes = (mode: ViewMode) => mode !== 'pie' && mode !== 'table'

export const EMPTY_RESULT = { case: undefined, value: undefined } as const
export const EMPTY_ARRAY: never[] = []

export const getPageDescription = (insightType: InsightType) => {
  if (insightType === InsightType.TRENDS) return t`Analyze event trends`
  if (insightType === InsightType.SESSION_STATS) return t`Analyze sessions over time`
  if (insightType === InsightType.RETENTION) return t`Analyze retention over time`
  if (insightType === InsightType.USER_FLOW) return t`Explore how sessions move between events`
  if (insightType === InsightType.TOP_K) return t`Rank top events, property values, or users`
  if (insightType === InsightType.MAP) return t`See where in the world your traffic comes from`
  return t`Analyze step-by-step conversion`
}
