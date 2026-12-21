import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { chartEventLimit, formatLimit, limitReason } from '@/lib/query-limits'

export const GRANULARITIES = [
  { label: 'Hour', value: Granularity.HOUR },
  { label: 'Day', value: Granularity.DAY },
  { label: 'Week', value: Granularity.WEEK },
  { label: 'Month', value: Granularity.MONTH },
] as const

export const GRANULARITY_VALUES = GRANULARITIES.map(x => x.value) as Granularity[]

export const AGGREGATIONS = [
  { label: 'Total events', value: AggregationType.TOTAL },
  { label: 'Unique users', value: AggregationType.UNIQUE_USERS },
  { label: 'Avg per user', value: AggregationType.PER_USER_AVG },
  { label: 'Sum', value: AggregationType.SUM },
  { label: 'Average', value: AggregationType.AVG },
  { label: 'Min', value: AggregationType.MIN },
  { label: 'Max', value: AggregationType.MAX },
] as const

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

export const INSIGHT_TYPES = [
  { label: 'Trends', value: InsightType.TRENDS },
  { label: 'Funnel', value: InsightType.FUNNEL },
  { label: 'Retention', value: InsightType.RETENTION },
  { label: 'User flow', value: InsightType.USER_FLOW },
  { label: 'Top K', value: InsightType.TOP_K },
  { label: 'Map', value: InsightType.MAP },
] as const

export const INSIGHT_TYPE_VALUES = INSIGHT_TYPES.map(x => x.value) as InsightType[]

// Retention takes 2 events (cohort + return), top-k and map 1 (the optional scope event): their shape, not a
// limit, so their "+ Event" just goes once full. Every other chart is held to the server's limit, and says so.
const isShaped = (insightType: InsightType) =>
  insightType === InsightType.RETENTION || insightType === InsightType.TOP_K || insightType === InsightType.MAP

const eventLimit = (insightType: InsightType) => {
  if (isShaped(insightType)) return undefined
  return chartEventLimit(insightType === InsightType.FUNNEL)
}

// Max event entries an insight type accepts. Single source of truth for the maxEvents UI cap and the
// truncate-on-type-switch effect.
export const eventEntryCap = (insightType: InsightType): number | undefined => {
  if (insightType === InsightType.RETENTION) return 2
  if (insightType === InsightType.TOP_K || insightType === InsightType.MAP) return 1
  return eventLimit(insightType)?.max
}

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
  return `${limit.sentence}. Kept the first ${formatLimit(limit.max)}.`
}

// Every member here is a trends chart that `renderChart` can draw. There is deliberately no
// 'sankey': content.tsx routes a user-flow chart on its insight type or result case, before the
// chart switch is reached, so a member for them would be a value that switch has no branch for,
// which is exactly how a trends tile set to Sankey ended up silently drawing bars.
// DashboardTileViewMode.SANKEY still exists for persistence; it maps to the default here.
export type ViewMode = 'line' | 'area' | 'bar-grouped' | 'bar-stacked' | 'pie' | 'table'

export const VIEW_MODES: readonly { label: string; value: ViewMode }[] = [
  { label: 'Line', value: 'line' },
  { label: 'Area', value: 'area' },
  { label: 'Bar (grouped)', value: 'bar-grouped' },
  { label: 'Bar (stacked)', value: 'bar-stacked' },
  { label: 'Pie', value: 'pie' },
  { label: 'Table', value: 'table' },
]

// Whether a view draws its trends over time, as the only charts with notes do.
export const viewDrawsNotes = (mode: ViewMode) => mode !== 'pie' && mode !== 'table'

export const EMPTY_RESULT = { case: undefined, value: undefined } as const
export const EMPTY_ARRAY: never[] = []

export const getPageDescription = (insightType: InsightType) => {
  if (insightType === InsightType.TRENDS) return 'Analyze event trends'
  if (insightType === InsightType.RETENTION) return 'Analyze cohort retention over time'
  if (insightType === InsightType.USER_FLOW) return 'Explore how sessions move between events'
  if (insightType === InsightType.TOP_K) return 'Rank top events, property values, or users'
  if (insightType === InsightType.MAP) return 'See where in the world your traffic comes from'
  return 'Analyze step-by-step conversion'
}
