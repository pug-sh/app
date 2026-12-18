import { create } from '@bufbuild/protobuf'
import { useAtomValue } from 'jotai'
import { createContext, use, useMemo } from 'react'
import type { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import type { DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { queryInsights } from '@/api/insights-query'
import { insightsRPCAtom } from '@/api/rpc'
import type { TimeRange } from '@/components/date-range-picker'
import { activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import type { SeriesColor } from '@/lib/event-colors'
import { alignRangeStart } from '@/lib/granularity'
import { toProtoTimeRange } from '@/lib/timestamp'
import { AnnotationsProvider } from '../insights/charts/annotations-context'
import type { CompareCaption } from '../insights/content'
import { resultFor } from '../insights/helpers'
import { mapSpecIncompleteReason } from '../insights/map'
import { topKSpecIncompleteReason } from '../insights/top-k'
import { userFlowSpecIncompleteReason } from '../insights/user-flow'
import {
  buildComparisonQuery,
  type CompareTo,
  compareToFromPeriod,
  drawsByBucket,
  formatCompareLabel,
  noDataText,
} from './compare-query'
import { InsightTileView } from './insight-tile-view'
import type { KpiCompare } from './kpi-tile'
import { getInitialGranularity, getProtoRange, specHasIncompleteNumericAggregation, specHasNoSubject } from './query'

// Sets the range of the page a tile is on to one dragged across the tile's chart. A context, since the two are many
// components apart. A page without a range of its own to change leaves it out.
export const PageZoomContext = createContext<((range: TimeRange) => void) | undefined>(undefined)

// User-flow, top-k, map and session specs all carry no events: user-flow runs once its flow
// config is valid, top-k as soon as the ranking config is complete, map as soon as its measure
// resolves, and session (traffic-analytics) specs as soon as `spec.session` is present; the
// event-count gate would never let them run. Everything else needs at least one event and (for
// trends) a resolved numeric-aggregation property.
const queryReady = (query: QueryRequest) => {
  const spec = query.spec
  if (spec?.insightType === InsightType.USER_FLOW) {
    return !userFlowSpecIncompleteReason(spec)
  }
  if (spec?.insightType === InsightType.TOP_K) {
    return !topKSpecIncompleteReason(spec)
  }
  if (spec?.insightType === InsightType.MAP) {
    return !mapSpecIncompleteReason(spec)
  }
  return !specHasNoSubject(spec) && !specHasIncompleteNumericAggregation(spec)
}

export const DashboardInsightContent = ({
  tile,
  viewMode,
  query,
  defaultTimeRange,
  timeRangeOverride,
  granularityOverride,
  queryKeyPrefix,
  compareTo,
  compact = false,
  kpiMetadata,
  lightMetrics = false,
  hideSummary = false,
  seriesLabel,
  seriesColor,
  onComparisonCaption,
  emptyQualifier,
}: {
  // Pass either a full DashboardTile (for dashboard pages, where threshold + compare
  // + viz options apply) or just a viewMode (for overview/static tiles).
  tile?: DashboardTile
  viewMode?: DashboardTileViewMode
  query: QueryRequest | undefined
  defaultTimeRange: TimeRangePreset | undefined
  timeRangeOverride?: TimeRange
  granularityOverride?: Granularity
  queryKeyPrefix: string
  // What to compare against, drawn dashed on a chart. Overrides any tile.compare; used by the Overview,
  // whose compare setting is the page's, not a tile's.
  compareTo?: CompareTo
  compact?: boolean
  kpiMetadata?: string
  lightMetrics?: boolean
  // Suppress the chart's value·avg·peak summary row (forwarded to InsightTileView's hideSummary).
  hideSummary?: boolean
  seriesLabel?: string
  seriesColor?: SeriesColor
  onComparisonCaption?: (caption: CompareCaption | undefined) => void
  emptyQualifier?: string
}) => {
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const zoomPage = use(PageZoomContext)
  // Key the memo on the embedded range's *content* (primitive millis), not on `query`'s
  // identity. Callers rebuild `query` inline each render; keying on identity re-ran the
  // preset resolver, so new Date() advanced timeRange.to on every render, the stringified
  // queryKey changed, and useDebouncedQuery refetched in an infinite loop.
  const embeddedRange = query ? getProtoRange(query.timeRange) : undefined
  const embeddedFromMs = embeddedRange?.from.getTime()
  const embeddedToMs = embeddedRange?.to.getTime()
  const effectiveTimeRange = useMemo(
    () =>
      timeRangeOverride ??
      resolveDashboardTimeRangePreset(
        defaultTimeRange,
        embeddedFromMs !== undefined && embeddedToMs !== undefined
          ? { from: new Date(embeddedFromMs), to: new Date(embeddedToMs) }
          : undefined,
      ),
    [defaultTimeRange, timeRangeOverride, embeddedFromMs, embeddedToMs],
  )
  const effectiveGranularity = useMemo(
    () => granularityOverride ?? getInitialGranularity(query),
    [granularityOverride, query],
  )

  // The window actually sent. Compare-vs-prior derives from this and not the raw range, so the two
  // periods stay equal-length and adjacent rather than overlapping by the flooring slice.
  const alignedTimeRange = useMemo(
    () => ({ from: alignRangeStart(effectiveTimeRange, effectiveGranularity, timeZone), to: effectiveTimeRange.to }),
    [effectiveTimeRange, effectiveGranularity, timeZone],
  )

  // The prior period shifts the aligned window, but names its unit off the unaligned one.
  const compareWindow = useMemo(
    () => ({ queried: alignedTimeRange, selected: effectiveTimeRange, timeZone }),
    [alignedTimeRange, effectiveTimeRange, timeZone],
  )

  const effectiveQuery = useMemo(() => {
    if (!query) return undefined
    return create(QueryRequestSchema, {
      ...query,
      granularity: effectiveGranularity,
      timeRange: create(TimeRangeSchema, toProtoTimeRange(alignedTimeRange)),
    })
  }, [effectiveGranularity, alignedTimeRange, query])

  const projectId = headers?.['x-project-id'] ?? ''
  const queryKey = stringifyQueryKey({
    prefix: queryKeyPrefix,
    projectId,
    query: effectiveQuery,
  })
  const { data, dataKey, error, retry } = useDebouncedQuery(
    queryKey,
    async signal => {
      if (!effectiveQuery) throw new Error('Missing tile query')
      return resultFor(effectiveQuery, await queryInsights(insightsRPC, effectiveQuery, headers, signal))
    },
    { enabled: !!effectiveQuery && !!headers && queryReady(effectiveQuery), debounceMs: 0 },
  )

  const compareSetting = compareTo ?? compareToFromPeriod(tile?.compare)
  const comparisonQuery = useMemo(
    () => buildComparisonQuery(effectiveQuery, compareWindow, compareSetting),
    [effectiveQuery, compareWindow, compareSetting],
  )
  const comparisonQueryKey = stringifyQueryKey({
    prefix: `${queryKeyPrefix}::compare`,
    projectId,
    query: comparisonQuery,
  })
  const {
    data: comparisonData,
    dataKey: comparisonDataKey,
    error: comparisonError,
  } = useDebouncedQuery(
    comparisonQueryKey,
    async signal => {
      if (!comparisonQuery) throw new Error('Missing comparison query')
      return resultFor(comparisonQuery, await queryInsights(insightsRPC, comparisonQuery, headers, signal))
    },
    { enabled: !!comparisonQuery && !!headers, debounceMs: 0 },
  )

  // Gated on the query rather than the view mode, so both readers (the KPI delta and the dashed
  // chart series) get it, and neither can be handed a window that wasn't queried.
  const compare = useMemo<KpiCompare | undefined>(() => {
    if (compareSetting === 'off' || !comparisonQuery) return undefined
    const compareLabel = formatCompareLabel(compareWindow, compareSetting)
    if (comparisonError) return { error: true, label: compareLabel }
    // Until both windows land: a comparison alone has no delta, and its fallback row is a different height.
    // Each hook keeps its last answer when the window changes, so an answer counts only under its own key:
    // a new range's comparison can land first, beside the old range's total.
    const currentAnswered = (data !== undefined && dataKey === queryKey) || error !== null
    if (!comparisonData || comparisonDataKey !== comparisonQueryKey || !currentAnswered) {
      return { pending: true, label: compareLabel }
    }
    const { result, granularity, fillRange } = comparisonData
    if (result.case !== 'trends') return undefined
    // Trends drop empty buckets, so a window without a single point held nothing. A point worth 0 is data.
    if (result.value.series.every(series => series.points.length === 0)) {
      return { empty: true, label: noDataText(compareSetting) }
    }
    return { series: [...result.value.series], label: compareLabel, granularity, fillRange }
  }, [
    comparisonQuery,
    comparisonError,
    comparisonData,
    comparisonDataKey,
    comparisonQueryKey,
    data,
    dataKey,
    queryKey,
    error,
    compareWindow,
    compareSetting,
  ])

  const drawnGranularity = data?.granularity ?? effectiveGranularity

  // Its notes are read over the window it draws: the drawn result's, so while another range loads they stay on the
  // buckets on screen. An Overview tile with no range picked keeps a window of its own, so no one window would match
  // every tile on the page. Tiles over one window share the read.
  return (
    <AnnotationsProvider
      range={data?.range ?? effectiveTimeRange}
      granularity={drawnGranularity}
      chartQuery={data?.spec}
      onZoom={zoomPage}
    >
      <InsightTileView
        tile={tile}
        viewMode={viewMode}
        spec={effectiveQuery?.spec}
        result={data?.result ?? { case: undefined, value: undefined }}
        granularity={drawnGranularity}
        fillRange={data?.fillRange}
        error={error}
        onRetry={retry}
        compare={compare}
        comparePrior={compareTo !== undefined && compareTo !== 'off' && drawsByBucket(compareTo, drawnGranularity)}
        compact={compact}
        kpiMetadata={kpiMetadata}
        lightMetrics={lightMetrics}
        hideSummary={hideSummary}
        seriesLabel={seriesLabel}
        seriesColor={seriesColor}
        onComparisonCaption={onComparisonCaption}
        emptyQualifier={emptyQualifier}
      />
    </AnnotationsProvider>
  )
}
