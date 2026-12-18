import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import {
  type DashboardTile,
  DashboardTileViewMode,
  VisualizationOptions_LegendPosition,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type Granularity,
  type InsightQuerySpec,
  InsightType,
  type QueryResponse,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { fadedSeriesColor, getIndexedColor, getSeriesColor, type SeriesColor } from '@/lib/event-colors'
import type { ChartComparison } from '../insights/charts'
import { formatTooltipDate } from '../insights/charts/helpers'
import { isIncompleteNumericAggregation } from '../insights/constants'
import { type CompareCaption, InsightsContent } from '../insights/content'
import {
  alignComparisonValues,
  breakdownLabel,
  buildChartData,
  disambiguateLabels,
  emptyReadsAsZero,
  sortFunnelSteps,
  specAggregationResolver,
  trendSeriesColor,
  trendSeriesNames,
} from '../insights/helpers'
import { mapSpecIncompleteReason } from '../insights/map'
import { topKSpecIncompleteReason } from '../insights/top-k'
import { userFlowSpecIncompleteReason } from '../insights/user-flow'
import { BREAKDOWN_RESPONSE_LIMIT } from './constants'
import { type KpiCompare, KpiTile } from './kpi-tile'
import { specHasNoSubject } from './query'
import { dashboardTileViewModeToViewMode, resolveDashboardLegendPosition } from './tile-settings'

export const formatYAxisValue = (format: VisualizationOptions_YAxisFormat | undefined) => {
  return (value: number): string => {
    if (!Number.isFinite(value)) return '–'
    switch (format) {
      case VisualizationOptions_YAxisFormat.PERCENT:
        return `${(value * 100).toFixed(1)}%`
      case VisualizationOptions_YAxisFormat.DURATION_MS:
        return formatDuration(value)
      case VisualizationOptions_YAxisFormat.COMPACT:
        return value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })
      default:
        return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    }
  }
}

const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = seconds / 60
  if (minutes < 60) return `${minutes.toFixed(1)}m`
  return `${(minutes / 60).toFixed(1)}h`
}

const noop = () => {}

// Presentational core of an insight tile: given an already-resolved query result
// (from a live fetch OR a server-pre-rendered RenderedTile) plus the tile's spec,
// derive the chart series and render either a KPI or the full InsightsContent.
// Holds no RPC or fetching (it reads only the theme, so colors adapt, and the active
// project's zone, which `timeZone` overrides): both the authenticated tile
// (DashboardInsightContent) and the public shared tile (SharedTileBody) render through this.
export const InsightTileView = ({
  tile,
  viewMode,
  spec,
  result,
  granularity,
  error,
  pending = false,
  onRetry,
  compare,
  comparePrior = false,
  compact = false,
  kpiMetadata,
  lightMetrics = false,
  hideSummary = false,
  seriesLabel,
  seriesColor,
  onComparisonCaption,
  emptyQualifier,
  timeZone: timeZoneProp,
  fillRange,
}: {
  // Pass either a full DashboardTile (for dashboard pages, where threshold + compare
  // + viz options apply) or just a viewMode (for overview/static tiles).
  tile?: DashboardTile
  viewMode?: DashboardTileViewMode
  spec: InsightQuerySpec | undefined
  result: QueryResponse['result']
  granularity: Granularity
  error?: string | null
  // No answer yet to a query that has been sent.
  pending?: boolean
  onRetry?: () => void
  // Live compare only; the public render has no comparison and passes undefined.
  compare?: KpiCompare
  // Opt-in rather than implied by `compare`, so a KPI tile configured to compare and later switched
  // to a chart view doesn't grow a line from a control its config panel no longer shows.
  comparePrior?: boolean
  compact?: boolean
  kpiMetadata?: string
  lightMetrics?: boolean
  // Suppress the chart's value·avg·peak summary row, folded into the hideLegend gate that renders it.
  hideSummary?: boolean
  // Name a single-series trend after what it measures. The traffic chart scopes every stat to the
  // navigation event, so the backend labels all six series `page_view`, meaningless in a tooltip
  // under a "Visitors" / "Bounce rate" title.
  seriesLabel?: string
  // A single series's colour, overriding the event kind's (the traffic chart matches its stat tiles).
  seriesColor?: SeriesColor
  onComparisonCaption?: (caption: CompareCaption | undefined) => void
  emptyQualifier?: string
  // The zone the result was bucketed in, when no active project names it (the public shared page).
  timeZone?: string
  // The range a trend's axis is filled out to, from the result itself (see resultFor).
  fillRange?: TimeRange
}) => {
  const resolvedViewMode = tile?.viewMode ?? viewMode
  const effectiveViewMode = useMemo(() => dashboardTileViewModeToViewMode(resolvedViewMode), [resolvedViewMode])

  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)
  const projectTimeZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = timeZoneProp ?? projectTimeZone

  // A configured Y-axis format drives the chart axis ticks; Plain/unspecified is
  // left undefined so charts keep their compact default.
  const yAxisFormat = tile?.visualization?.yAxisFormat
  const yTickFormatter = useMemo(() => {
    if (yAxisFormat === undefined || yAxisFormat === VisualizationOptions_YAxisFormat.UNSPECIFIED) return undefined
    return formatYAxisValue(yAxisFormat)
  }, [yAxisFormat])
  let legendPosition: 'top' | 'bottom' | 'right' | undefined
  if (tile) {
    const resolvedLegendPosition = resolveDashboardLegendPosition(tile.visualization?.legendPosition)
    if (resolvedLegendPosition === VisualizationOptions_LegendPosition.RIGHT) {
      legendPosition = 'right'
    } else if (resolvedLegendPosition === VisualizationOptions_LegendPosition.BOTTOM) {
      legendPosition = 'bottom'
    } else {
      legendPosition = 'top'
    }
  }

  const trendSeries = useMemo(() => (result.case === 'trends' ? [...result.value.series] : []), [result])
  const funnelSeriesList = useMemo(() => (result.case === 'funnel' ? result.value.series : []), [result])
  const retentionSeriesList = useMemo(() => (result.case === 'retention' ? result.value.series : []), [result])
  const topKRows = useMemo(() => (result.case === 'topK' ? result.value.rows : []), [result])
  const userFlowResult = useMemo(() => (result.case === 'userFlow' ? result.value : undefined), [result])
  const chartData = useMemo(
    () => buildChartData(trendSeries, granularity, timeZone, fillRange),
    [trendSeries, granularity, timeZone, fillRange],
  )
  const kindOrder = useMemo(() => (spec?.events ?? []).map(entry => entry.event?.kind ?? ''), [spec?.events])
  const breakdowns = useMemo(() => (spec?.breakdowns ?? []).map(item => item.property), [spec?.breakdowns])
  const funnelSeriesData = useMemo(() => {
    const labels = disambiguateLabels(
      funnelSeriesList.map((series, index) => breakdownLabel(series.breakdown, `Series ${index + 1}`)),
    )
    return funnelSeriesList.map((series, index) => ({
      label: labels[index],
      steps: sortFunnelSteps(series.steps, kindOrder),
      // Breakdown funnels: distinct color per split (see getIndexedColor).
      color: getIndexedColor(index).dot,
    }))
  }, [funnelSeriesList, kindOrder, themeRevision])
  const retentionLabels = useMemo(
    () =>
      disambiguateLabels(
        retentionSeriesList.map((series, index) => breakdownLabel(series.breakdown, `Series ${index + 1}`)),
      ),
    [retentionSeriesList],
  )
  const retentionCohorts = useMemo(() => retentionSeriesList[0]?.cohorts ?? [], [retentionSeriesList])
  const isTrends = spec?.insightType === InsightType.TRENDS
  const isRetention = spec?.insightType === InsightType.RETENTION
  const isUserFlow = spec?.insightType === InsightType.USER_FLOW
  const isTopK = spec?.insightType === InsightType.TOP_K
  const isMap = spec?.insightType === InsightType.MAP
  const topKIncompleteReason = isTopK ? topKSpecIncompleteReason(spec) : null
  const mapIncompleteReason = isMap ? mapSpecIncompleteReason(spec) : null
  const userFlowIncompleteReason = isUserFlow ? userFlowSpecIncompleteReason(spec) : null
  const seriesNames = useMemo(() => {
    if (result.case === 'retention') {
      return retentionCohorts.map((cohort, index) => cohort.cohort || `Cohort ${index + 1}`)
    }

    const names = trendSeriesNames(trendSeries)
    if (seriesLabel && names.length === 1) return [seriesLabel]
    return names
  }, [result.case, retentionCohorts, trendSeries, seriesLabel])
  const seriesColors = useMemo(() => {
    // Breakdown splits (by $os, $utmSource, …) have no semantic palette identity,
    // so color them by index for distinctness; coloring by the "event · value"
    // label made every split inherit the event's family hue (all blue). Without a
    // breakdown, keep the event kind's semantic color unless the caller names one.
    if (result.case === 'trends') {
      if (seriesColor && trendSeries.length === 1) return [seriesColor]
      return trendSeries.map((series, index) => trendSeriesColor(series, index))
    }
    return seriesNames.map((name, index) => getSeriesColor(name, index))
  }, [result.case, trendSeries, seriesNames, themeRevision, seriesColor])
  // The prior window as a dashed reference series, in a receded shade of the live one's color.
  // Single-series only: a dashed twin per split doubles a breakdown's lines with no way to tell
  // which pairs with which, and the two windows' splits need not match.
  const chartComparison = useMemo<ChartComparison | undefined>(() => {
    if (!(comparePrior && compare && 'series' in compare)) return undefined
    // One window can land at a new granularity before the other, and its buckets can't be laid over the other's.
    if (trendSeries.length !== 1 || chartData.length === 0 || compare.granularity !== granularity) return undefined
    // Gridded over its own window as the current one is, so bucket i is the same hour or day into each, and cut to
    // the buckets the current axis drew: it stops at the bucket in progress.
    const prior = buildChartData(compare.series.slice(0, 1), compare.granularity, timeZone, compare.fillRange)
    const values = alignComparisonValues(
      prior.slice(0, chartData.length).map(point => point.values[0]),
      chartData.length,
    )
    const color = seriesColors[0]
    if (values.length === 0 || !color) return undefined
    return { label: compare.label, values, color: fadedSeriesColor(color) }
  }, [comparePrior, compare, trendSeries.length, chartData.length, seriesColors, granularity, timeZone])
  // One resolver, two result sets: the series below and (for a KPI) the comparison window, which
  // is its own query and must not be read through this one's indices.
  const aggregationFor = useMemo(() => specAggregationResolver(spec), [spec])
  const seriesAggregations = useMemo(() => trendSeries.map(aggregationFor), [trendSeries, aggregationFor])
  const hasIncompleteNumericAggregation = useMemo(
    () =>
      (spec?.events ?? []).some(entry => isIncompleteNumericAggregation(entry.aggregation, entry.aggregationProperty)),
    [spec?.events],
  )

  // KPI tiles short-circuit the chart pipeline. The compare delta (when present) is
  // assembled by the caller; the public render has no comparison, so `compare` is
  // undefined and KpiTile degrades to a no-delta sparkline. Top-k results are not
  // series-shaped, so they always render through the ranked list regardless of view mode, and a
  // map is not series-shaped either.
  if (tile && resolvedViewMode === DashboardTileViewMode.KPI && !isTopK && !isMap) {
    return (
      <div className="h-full min-h-0 overflow-hidden">
        {error ? (
          <div className="flex h-full flex-col items-start justify-center gap-2">
            <p className="line-clamp-2 text-sm font-medium">{error}</p>
            {onRetry ? (
              <Button variant="outline" size="xs" onClick={onRetry}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : (
          <KpiTile
            tile={tile}
            currentSeries={trendSeries}
            aggregationFor={aggregationFor}
            compare={compare}
            formatValue={formatYAxisValue(tile.visualization?.yAxisFormat)}
            formatDate={date => formatTooltipDate(date, granularity, timeZone)}
            metadata={kpiMetadata}
            lightMetric={lightMetrics}
            zeroWhenEmpty={result.case === 'trends' && emptyReadsAsZero(spec)}
            pending={pending}
          />
        )}
      </div>
    )
  }

  return (
    <div className="h-full min-h-0 overflow-hidden">
      <InsightsContent
        error={error ?? null}
        retry={onRetry ?? noop}
        unknownResultCase={
          !!result.case && !['trends', 'funnel', 'retention', 'topK', 'userFlow'].includes(result.case)
        }
        resultCase={result.case}
        resultSeriesCount={
          result.case === 'trends' || result.case === 'funnel' || result.case === 'retention'
            ? result.value.series.length
            : 0
        }
        isRetention={isRetention}
        isTrends={isTrends}
        isUserFlow={isUserFlow}
        hasIncompleteNumericAggregation={hasIncompleteNumericAggregation}
        chartData={chartData}
        seriesNames={seriesNames}
        seriesColors={seriesColors}
        seriesAggregations={seriesAggregations}
        viewMode={effectiveViewMode}
        granularity={granularity}
        breakdowns={breakdowns}
        breakdownResponseLimit={spec?.breakdownLimit ?? BREAKDOWN_RESPONSE_LIMIT}
        retentionSeriesList={retentionSeriesList}
        retentionLabels={retentionLabels}
        retentionCohorts={retentionCohorts}
        funnelSeriesData={funnelSeriesData}
        userFlowResult={userFlowResult}
        userFlowProperty={spec?.userFlow?.nodeProperty}
        isMap={isMap}
        mapIncompleteReason={mapIncompleteReason}
        isTopK={isTopK}
        topKRows={topKRows}
        topKDimension={spec?.topK?.dimension}
        topKProperty={spec?.topK?.property}
        topKMetric={spec?.topK?.metric}
        topKOmitOthers={spec?.topK?.omitOthers}
        topKIncompleteReason={topKIncompleteReason}
        userFlowIncompleteReason={userFlowIncompleteReason}
        // hideLegend is the SummaryStats gate; the traffic chart opts in via hideSummary (it passes no tile).
        hideLegend={tile?.visualization?.hideLegend || hideSummary}
        legendPosition={legendPosition}
        showPieLabels={tile?.visualization?.hidePieLabels !== true}
        yTickFormatter={yTickFormatter}
        comparison={chartComparison}
        comparisonEmpty={comparePrior && !!compare && 'empty' in compare}
        onComparisonCaption={onComparisonCaption}
        emptyQualifier={emptyQualifier}
        awaitingEvent={specHasNoSubject(spec)}
        compact={compact}
        lightNumbers={lightMetrics}
        timeZone={timeZone}
      />
    </div>
  )
}
