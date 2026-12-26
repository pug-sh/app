import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import {
  type DashboardTile,
  DashboardTileViewMode,
  VisualizationOptions_LegendPosition,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightType,
  type QueryResponse,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { EmptyQualifier } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { fadedSeriesColor, getIndexedColor, getSeriesColor, type SeriesColor } from '@/lib/event-colors'
import { tileAnalysis } from '../insights/analysis'
import type { BandRange, ChartBand, ChartComparison } from '../insights/charts'
import { formatTooltipDate } from '../insights/charts/helpers'
import { cohortMetricsMissing } from '../insights/cohort-metrics'
import { isIncompleteNumericAggregation } from '../insights/constants'
import { type CompareCaption, InsightsContent } from '../insights/content'
import { drawTrends, formulaFigure, useTrendsDraw } from '../insights/formula-series'
import {
  alignComparisonValues,
  bandOver,
  breakdownLabel,
  cohortName,
  disambiguateLabels,
  emptyReadsAsZero,
  seriesName,
  sortFunnelSteps,
  sortTrendSeries,
} from '../insights/helpers'
import { mapSpecIncompleteReason } from '../insights/map'
import { topKSpecIncompleteReason } from '../insights/top-k'
import { userFlowSpecIncompleteReason } from '../insights/user-flow'
import { formatValue, tileValueFormat } from '../insights/value-format'
import { BREAKDOWN_RESPONSE_LIMIT } from './constants'
import { KpiAwaitingEvent, type KpiCompare, KpiTile } from './kpi-tile'
import { specHasNoSubject } from './query'
import { dashboardTileViewModeToViewMode, resolveDashboardLegendPosition } from './tile-settings'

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
  tileSpec = spec,
  answersTileSpec = true,
  result,
  granularity,
  error,
  limitReason,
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
  usualHours,
  onBandDrawn,
  emptyQualifier,
  timeZone: timeZoneProp,
  fillRange,
  coveredRange = fillRange,
}: {
  // Pass either a full DashboardTile (for dashboard pages, where threshold + compare
  // + viz options apply) or just a viewMode (for overview/static tiles).
  tile?: DashboardTile
  viewMode?: DashboardTileViewMode
  // The spec the result answers.
  spec: InsightQuerySpec | undefined
  // The tile's own, when `spec` is the query's: its formulas and hidden events draw over the result.
  tileSpec?: InsightQuerySpec
  // Whether the result was asked for `tileSpec`'s rows as they are: until then its formulas wait for the next one.
  answersTileSpec?: boolean
  result: QueryResponse['result']
  granularity: Granularity
  error?: string | null
  // Why the query wasn't sent: it breaks a limit the server refuses on. Drawn in place of any answer.
  limitReason?: string
  // No answer yet to a query that has been sent.
  pending?: boolean
  onRetry?: () => void
  // Live compare only; the public render has no comparison and passes undefined.
  compare?: KpiCompare
  // Whether a line or area chart may draw `compare`: an offset shorter than a bucket can't (drawsByBucket).
  comparePrior?: boolean
  compact?: boolean
  kpiMetadata?: string
  lightMetrics?: boolean
  // Suppress the chart's value, average and peak summary row, folded into the hideLegend gate that renders it.
  hideSummary?: boolean
  // Name a single-series trend after what it measures. The traffic chart scopes every stat to the
  // navigation event, so the backend labels all six series `page_view`, meaningless in a tooltip
  // under a "Visitors" / "Bounce rate" title.
  seriesLabel?: string
  // A single series's colour, overriding the event kind's (the traffic chart matches its stat tiles).
  seriesColor?: SeriesColor
  onComparisonCaption?: (caption: CompareCaption | undefined) => void
  // What is usual for each hour, by its start in ms, asked with the spec the result answers.
  usualHours?: ReadonlyMap<number, BandRange>
  onBandDrawn?: (drawn: boolean) => void
  emptyQualifier?: EmptyQualifier
  // The zone the result was bucketed in, when no active project names it (the public shared page).
  timeZone?: string
  // The range a trend's axis is filled out to, from the result itself (see resultFor).
  fillRange?: TimeRange
  // The range the answer covers. An average counts its empty buckets, which the axis can leave out.
  coveredRange?: TimeRange
}) => {
  const resolvedViewMode = tile?.viewMode ?? viewMode
  const effectiveViewMode = useMemo(() => dashboardTileViewModeToViewMode(resolvedViewMode), [resolvedViewMode])

  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)
  const projectTimeZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = timeZoneProp ?? projectTimeZone

  const visualization = tile?.visualization
  const valueFormat = useMemo(() => tileValueFormat(visualization), [visualization])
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

  const kindOrder = useMemo(() => (spec?.events ?? []).map(entry => entry.event?.kind ?? ''), [spec?.events])
  const trendSeries = useMemo(
    () => (result.case === 'trends' ? sortTrendSeries(result.value.series, kindOrder) : []),
    [result, kindOrder],
  )
  const funnelSeriesList = useMemo(() => (result.case === 'funnel' ? result.value.series : []), [result])
  const retentionSeriesList = useMemo(() => (result.case === 'retention' ? result.value.series : []), [result])
  const topKRows = useMemo(() => (result.case === 'topK' ? result.value.rows : []), [result])
  const userFlowResult = useMemo(() => (result.case === 'userFlow' ? result.value : undefined), [result])
  const draw = useTrendsDraw(spec, tileSpec, answersTileSpec)
  const analysis = useMemo(() => tileAnalysis(visualization, spec), [visualization, spec])
  // Apart from the rest of the analysis, so a goal being typed doesn't work the series out again.
  const { rolling, runningTotal } = analysis
  const drawing = useMemo(
    () => drawTrends(trendSeries, draw, granularity, timeZone, fillRange, { rolling, runningTotal }, coveredRange),
    [trendSeries, draw, granularity, timeZone, fillRange, coveredRange, rolling, runningTotal, themeRevision],
  )
  const chartData = drawing.chartData
  const breakdowns = useMemo(() => (spec?.breakdowns ?? []).map(item => item.property), [spec?.breakdowns])
  const funnelSeriesData = useMemo(() => {
    const labels = disambiguateLabels(
      funnelSeriesList.map((series, index) => breakdownLabel(series.breakdown, seriesName(index + 1))),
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
        retentionSeriesList.map((series, index) => breakdownLabel(series.breakdown, seriesName(index + 1))),
      ),
    [retentionSeriesList],
  )
  const retentionCohorts = useMemo(() => retentionSeriesList[0]?.cohorts ?? [], [retentionSeriesList])
  const isTrends = spec?.insightType === InsightType.TRENDS
  const isRetention = spec?.insightType === InsightType.RETENTION
  const isCohortMetrics = spec?.insightType === InsightType.COHORT_METRICS
  const isUserFlow = spec?.insightType === InsightType.USER_FLOW
  const isTopK = spec?.insightType === InsightType.TOP_K
  const isMap = spec?.insightType === InsightType.MAP
  const topKIncompleteReason = isTopK ? topKSpecIncompleteReason(spec) : null
  const mapIncompleteReason = isMap ? mapSpecIncompleteReason(spec) : null
  const userFlowIncompleteReason = isUserFlow ? userFlowSpecIncompleteReason(spec) : null
  const seriesNames = useMemo(() => {
    if (result.case === 'retention') {
      return retentionCohorts.map((cohort, index) => cohort.cohort || cohortName(index + 1))
    }

    if (seriesLabel && drawing.names.length === 1) return [seriesLabel]
    return drawing.names
  }, [result.case, retentionCohorts, drawing, seriesLabel])
  const seriesColors = useMemo(() => {
    // A caller's seriesColor wins on a lone series; otherwise see drawTrends.
    if (result.case === 'trends') {
      if (seriesColor && drawing.colors.length === 1) return [seriesColor]
      return drawing.colors
    }
    return seriesNames.map((name, index) => getSeriesColor(name, index))
  }, [result.case, drawing, seriesNames, themeRevision, seriesColor])
  // The prior window as a dashed reference series, in a receded shade of the live one's color.
  // Single-series only: a dashed twin per split doubles a breakdown's lines with no way to tell
  // which pairs with which, and the two windows' splits need not match.
  const chartComparison = useMemo<ChartComparison | undefined>(() => {
    if (!(comparePrior && compare && 'series' in compare)) return undefined
    // One window can land at a new granularity before the other, and its buckets can't be laid over the other's.
    if (compare.granularity !== granularity || chartData.length === 0) return undefined
    // Gridded over its own window as the current one is, so bucket i is the same hour or day into each, and cut to
    // the buckets the current axis drew: it stops at the bucket in progress. A formula runs on it as it does here.
    const prior = drawTrends(compare.series, draw, compare.granularity, timeZone, compare.fillRange, {
      rolling,
      runningTotal,
    })
    // An all-events tile can split the prior window by kind, where one dashed series would be part of its total.
    if (drawing.names.length !== 1 || prior.names.length !== 1) return undefined
    const values = alignComparisonValues(
      prior.chartData.slice(0, chartData.length).map(point => point.values[0]),
      chartData.length,
    )
    const color = seriesColors[0]
    // A prior formula that divides by zero throughout draws no line to caption.
    if (values.length === 0 || !color || values.every(Number.isNaN)) return undefined
    return { label: compare.label, values, color: fadedSeriesColor(color) }
  }, [
    comparePrior,
    compare,
    draw,
    drawing,
    chartData.length,
    seriesColors,
    granularity,
    timeZone,
    rolling,
    runningTotal,
  ])
  // A day starts with an hour that has a range, but its count is not that hour's.
  const band = useMemo<ChartBand | undefined>(() => {
    if (!usualHours || granularity !== Granularity.HOUR) return undefined
    const ranges = bandOver(chartData, usualHours)
    return ranges && { label: t`Usual`, ranges }
  }, [usualHours, granularity, chartData])
  // A KPI shows its first formula over every breakdown value, in both windows, and nothing without an answer.
  const kpiFormula = useMemo(() => {
    const [formula] = draw.formulas
    if (!formula || result.case !== 'trends') return undefined
    const current = formulaFigure(trendSeries, draw, formula, granularity, timeZone, fillRange)
    if (!(compare && 'series' in compare)) return { current, prior: undefined }
    const prior = formulaFigure(compare.series, draw, formula, compare.granularity, timeZone, compare.fillRange)
    return { current, prior: prior.total }
  }, [draw, result.case, compare, trendSeries, granularity, timeZone, fillRange])
  const hasIncompleteNumericAggregation = useMemo(
    () =>
      (spec?.events ?? []).some(entry => isIncompleteNumericAggregation(entry.aggregation, entry.aggregationProperty)),
    [spec?.events],
  )

  // KPI tiles short-circuit the chart pipeline. The compare delta (when present) is
  // assembled by the caller; the public render has no comparison, so `compare` is
  // undefined and KpiTile degrades to a no-delta sparkline. Top-k results are not
  // series-shaped, so they always render through the ranked list regardless of view mode, and
  // neither a map nor cohort metrics are series-shaped either.
  if (tile && resolvedViewMode === DashboardTileViewMode.KPI && !isTopK && !isMap && !isCohortMetrics) {
    return (
      <div className="h-full min-h-0 overflow-hidden">
        {limitReason ? (
          <div className="flex h-full flex-col items-start justify-center">
            <p className="line-clamp-4 text-sm text-muted-foreground" title={limitReason}>
              {limitReason}
            </p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-start justify-center gap-2">
            <p className="line-clamp-2 text-sm font-medium">{error}</p>
            {onRetry ? (
              <Button variant="outline" size="xs" onClick={onRetry} data-retry>
                <Trans>Retry</Trans>
              </Button>
            ) : null}
          </div>
        ) : spec && specHasNoSubject(spec) ? (
          <KpiAwaitingEvent />
        ) : (
          <KpiTile
            tile={tile}
            currentSeries={trendSeries}
            aggregationFor={draw.aggregationFor}
            formula={kpiFormula}
            compare={compare}
            formatValue={value => formatValue(value, valueFormat, 'full')}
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
        limitReason={limitReason}
        error={error ?? null}
        retry={onRetry ?? noop}
        unknownResultCase={
          !!result.case && !['trends', 'funnel', 'retention', 'cohortMetrics', 'topK', 'userFlow'].includes(result.case)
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
        points={drawing.points}
        analysis={analysis}
        seriesNames={seriesNames}
        seriesColors={seriesColors}
        seriesParts={drawing.parts}
        seriesAggregations={drawing.aggregations}
        seriesTotals={drawing.totals}
        recorded={drawing.recorded}
        viewMode={effectiveViewMode}
        granularity={granularity}
        breakdowns={breakdowns}
        breakdownResponseLimit={spec?.breakdownLimit ?? BREAKDOWN_RESPONSE_LIMIT}
        retentionSeriesList={retentionSeriesList}
        retentionLabels={retentionLabels}
        retentionCohorts={retentionCohorts}
        funnelSeriesData={funnelSeriesData}
        isCohortMetrics={isCohortMetrics}
        cohortMetricsLacks={cohortMetricsMissing(spec)}
        cohortMetricsResult={result.case === 'cohortMetrics' ? result.value : undefined}
        resultSpec={spec}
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
        valueFormat={valueFormat}
        comparison={chartComparison}
        comparisonEmpty={comparePrior && !!compare && 'empty' in compare}
        comparisonFailed={comparePrior && compare && 'error' in compare ? compare : undefined}
        onComparisonCaption={onComparisonCaption}
        band={band}
        onBandDrawn={onBandDrawn}
        emptyQualifier={emptyQualifier}
        awaitingEvent={specHasNoSubject(spec)}
        pending={pending}
        stale={!answersTileSpec}
        compact={compact}
        lightNumbers={lightMetrics}
        timeZone={timeZone}
      />
    </div>
  )
}
