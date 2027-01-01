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
import { useEventNamer } from '@/hooks/use-saved-events'
import type { SeriesColor } from '@/lib/event-colors'
import { tileAnalysis, VIEW_ANALYSIS } from '../insights/analysis'
import type { BandRange, ChartBand } from '../insights/charts'
import { formatTooltipDate } from '../insights/charts/helpers'
import type { EndCaption } from '../insights/charts/still-counting'
import { EMPTY_ARRAY, isIncompleteNumericAggregation } from '../insights/constants'
import { type CompareCaption, InsightsContent } from '../insights/content'
import { countUnseen, drawTrends, formulaFigure, useTrendsDraw, withoutUnseen } from '../insights/formula-series'
import { toFunnelSeriesData } from '../insights/funnel-series'
import {
  bandOver,
  breakdownLabel,
  disambiguateLabels,
  emptyReadsAsZero,
  isUnknownCase,
  rangeTotal,
  seriesName,
  sortTrendSeries,
} from '../insights/helpers'
import { mapSpecIncompleteReason } from '../insights/map'
import { NoneYet } from '../insights/none-yet'
import { compareWithPrior } from '../insights/period-change'
import { totalsMissing } from '../insights/retention-totals'
import { lowerIsBetter, sessionFormat } from '../insights/sessions'
import type { Counted } from '../insights/still-counting'
import { topKSpecIncompleteReason } from '../insights/top-k'
import { seriesTrends } from '../insights/trend'
import { useOverTime } from '../insights/use-over-time'
import { buildSankeyData, userFlowSpecIncompleteReason } from '../insights/user-flow'
import { linesAtZero, rangesByStart, showsUsualRange, useChartUsual } from '../insights/usual-range'
import { formatValue, tileValueFormat } from '../insights/value-format'
import { SERVER_BREAKDOWN_LIMIT } from './constants'
import { KpiAwaitingEvent, type KpiCompare, KpiReason, KpiTile, kpiBlockedReason } from './kpi-tile'
import { specHasNoSubject } from './query'
import { dashboardTileViewModeToViewMode, drawnViewMode, resolveDashboardLegendPosition } from './tile-settings'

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
  eventNames,
  granularity,
  error,
  limitReason,
  limitHint,
  pending = false,
  onRetry,
  compare,
  comparePrior = false,
  compact = false,
  alone,
  kpiMetadata,
  lightMetrics = false,
  hideSummary = false,
  seriesLabel,
  seriesColor,
  onComparisonCaption,
  usualHours,
  onBandDrawn,
  counted,
  onEndCaption,
  emptyQualifier,
  unseen,
  maybeUnseen = EMPTY_ARRAY,
  alike,
  movesOn,
  spendHas,
  readOnly,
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
  // What the answer calls its saved events. A public page knows no other names for them.
  eventNames?: QueryResponse['eventNames']
  granularity: Granularity
  error?: string | null
  // Why the query wasn't sent: it breaks a limit the server refuses on. Drawn in place of any answer.
  limitReason?: string | null
  // What helps, in a line below it. A number has no room for one.
  limitHint?: string
  // No answer yet to a query that has been sent.
  pending?: boolean
  onRetry?: () => void
  // Live compare only; the public render has no comparison and passes undefined.
  compare?: KpiCompare
  // Whether a line or area chart may draw `compare`: an offset shorter than a bucket can't (drawsByBucket).
  comparePrior?: boolean
  compact?: boolean
  // Whether it is the one chart of its page.
  alone?: boolean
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
  // The dates the result was asked for and when it was made, for the buckets that weren't over.
  counted?: Counted
  onEndCaption?: (caption: EndCaption | undefined) => void
  emptyQualifier?: EmptyQualifier
  // As InsightsContent has them.
  unseen?: readonly string[]
  // Those that may turn out to be unseen too, while nobody can tell yet.
  maybeUnseen?: readonly string[]
  alike?: string
  movesOn?: boolean
  spendHas?: readonly string[]
  // Whether nobody can change the chart from here, as on a public page.
  readOnly?: boolean
  // The zone the result was bucketed in, when no active project names it (the public shared page).
  timeZone?: string
  // The range a trend's axis is filled out to, from the result itself (see resultFor).
  fillRange?: TimeRange
  // The range the answer covers. An average counts its empty buckets, which the axis can leave out, and the columns of
  // who came back run to its end.
  coveredRange?: TimeRange
}) => {
  const resolvedViewMode = drawnViewMode(spec, tile?.viewMode ?? viewMode)
  const effectiveViewMode = useMemo(() => dashboardTileViewModeToViewMode(resolvedViewMode), [resolvedViewMode])

  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)
  const projectTimeZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = timeZoneProp ?? projectTimeZone

  const visualization = tile?.visualization
  const valueFormat = useMemo(() => sessionFormat(spec, tileValueFormat(visualization)), [spec, visualization])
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
  const analysis = useMemo(() => tileAnalysis(visualization, spec), [visualization, spec])
  // Apart from the rest of the analysis, so a goal being typed doesn't work the series out again.
  const { rolling, runningTotal } = analysis
  const usualShown = showsUsualRange({
    answered: spec,
    wanted: tileSpec,
    view: effectiveViewMode,
    rolling,
    runningTotal,
  })
  const sentSeries = useMemo(
    () => (result.case === 'trends' ? sortTrendSeries(result.value.series, kindOrder) : []),
    [result, kindOrder],
  )
  // Apart from the lines that were sent, which stay the same when a band lands behind them.
  const trendSeries = useMemo(() => {
    if (sentSeries.length > 0 || result.case !== 'trends') return sentSeries
    return linesAtZero(usualShown ? rangesByStart(result.value.usualRange?.points ?? []) : usualHours, spec)
  }, [sentSeries, result, usualShown, usualHours, spec])
  const funnelResult = result.case === 'funnel' ? result.value : undefined
  const retentionSeriesList = useMemo(() => (result.case === 'retention' ? result.value.series : []), [result])
  const topKRows = useMemo(() => (result.case === 'topK' ? result.value.rows : []), [result])
  const flowQuery = spec?.userFlow
  const userFlow = useMemo(
    () => (result.case === 'userFlow' ? buildSankeyData(result.value, flowQuery) : undefined),
    [result, flowQuery],
  )
  const nameOf = useEventNamer(eventNames)
  const asked = useTrendsDraw(spec, tileSpec, nameOf, answersTileSpec)
  const draw = useMemo(() => (unseen ? withoutUnseen(asked, unseen) : asked), [asked, unseen])
  const drawing = useMemo(
    () => drawTrends(trendSeries, draw, granularity, timeZone, fillRange, { rolling, runningTotal }, coveredRange),
    [trendSeries, draw, granularity, timeZone, fillRange, coveredRange, rolling, runningTotal, themeRevision],
  )
  const trends = useMemo(
    () =>
      analysis.trendLine && VIEW_ANALYSIS[effectiveViewMode].trendLine
        ? seriesTrends(drawing.tablePoints, granularity, timeZone, coveredRange)
        : undefined,
    [analysis.trendLine, effectiveViewMode, drawing, granularity, timeZone, coveredRange],
  )
  const usual = useChartUsual({
    isShown: usualShown,
    result,
    points: drawing.tablePoints,
    granularity,
    timeZone,
    range: coveredRange,
  })
  const chartData = drawing.chartData
  const breakdowns = useMemo(() => (spec?.breakdowns ?? []).map(item => item.property), [spec?.breakdowns])
  const funnelSeriesData = useMemo(
    () => toFunnelSeriesData(funnelResult, kindOrder, nameOf),
    [funnelResult, kindOrder, nameOf, themeRevision],
  )
  const overTime = useOverTime({ result, spec, granularity, coveredRange, counted }, timeZone, nameOf)
  const funnelBefore = comparePrior && compare && 'funnel' in compare ? compare.funnel : undefined
  const overTimeBefore = useOverTime(funnelBefore, timeZone, nameOf)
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
  const isUserFlow = spec?.insightType === InsightType.USER_FLOW
  const isTopK = spec?.insightType === InsightType.TOP_K
  const isMap = spec?.insightType === InsightType.MAP
  const topKIncompleteReason = isTopK ? topKSpecIncompleteReason(spec) : null
  const mapIncompleteReason = isMap ? mapSpecIncompleteReason(spec) : null
  const userFlowIncompleteReason = isUserFlow ? userFlowSpecIncompleteReason(spec) : null
  const seriesNames = useMemo(() => {
    if (seriesLabel && drawing.names.length === 1) return [seriesLabel]
    return drawing.names
  }, [drawing, seriesLabel])
  const seriesColors = useMemo(() => {
    // A caller's seriesColor wins on a lone series; otherwise see drawTrends.
    if (seriesColor && drawing.colors.length === 1) return [seriesColor]
    return drawing.colors
  }, [drawing, seriesColor])
  const chartComparison = useMemo(() => {
    if (!(comparePrior && compare && 'series' in compare)) return undefined
    return compareWithPrior(compare, {
      series: trendSeries,
      coveredRange,
      draw,
      granularity,
      timeZone,
      bucketCount: chartData.length,
      colors: seriesColors,
      analysis: { rolling, runningTotal },
    })
  }, [
    comparePrior,
    compare,
    trendSeries,
    coveredRange,
    draw,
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

  let kpiReason = kpiBlockedReason(draw, breakdowns.length > 0)
  if (drawing.lacksTotals) kpiReason = t`This server doesn't support this kind of chart yet`

  // What a number of sessions is where the server is too old to send the whole range's own.
  const averagesBuckets =
    !!spec?.session && !emptyReadsAsZero(spec) && trendSeries.some(series => rangeTotal(series) === undefined)

  // KPI tiles short-circuit the chart pipeline. The compare delta (when present) is
  // assembled by the caller; the public render has no comparison, so `compare` is
  // undefined and KpiTile degrades to a no-delta sparkline.
  if (tile && resolvedViewMode === DashboardTileViewMode.KPI) {
    return (
      <div className="h-full min-h-0 overflow-hidden">
        {limitReason ? (
          <KpiReason reason={limitReason} />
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
        ) : kpiReason ? (
          <KpiReason reason={kpiReason} />
        ) : (
          <KpiTile
            tile={tile}
            currentSeries={trendSeries}
            aggregationFor={draw.aggregationFor}
            formula={kpiFormula}
            compare={compare}
            formatValue={value => formatValue(value, valueFormat, 'full')}
            formatDate={date => formatTooltipDate(date, granularity, timeZone)}
            metadata={averagesBuckets ? t`avg` : kpiMetadata}
            lowerIsBetter={lowerIsBetter(spec)}
            lightMetric={lightMetrics}
            zeroWhenEmpty={result.case === 'trends' && emptyReadsAsZero(spec)}
            noneYet={unseen && unseen.length > 0 ? <NoneYet unseen={unseen} nameOf={nameOf} /> : undefined}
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
        limitHint={limitHint}
        error={error ?? null}
        retry={onRetry}
        unknownResultCase={isUnknownCase(result.case)}
        resultCase={result.case}
        resultSeriesCount={
          result.case === 'funnel' || result.case === 'retention' ? result.value.series.length : trendSeries.length
        }
        isRetention={isRetention}
        isTrends={isTrends}
        isUserFlow={isUserFlow}
        hasIncompleteNumericAggregation={hasIncompleteNumericAggregation}
        chartData={chartData}
        points={drawing.points}
        analysis={analysis}
        trends={trends}
        seriesNames={seriesNames}
        seriesColors={seriesColors}
        seriesParts={drawing.parts}
        seriesAggregations={drawing.aggregations}
        seriesTotals={drawing.totals}
        lacksTotals={drawing.lacksTotals}
        recorded={drawing.recorded}
        viewMode={effectiveViewMode}
        nestedTotals={result.case === 'trends' ? result.value.nestedTotals : undefined}
        granularity={granularity}
        breakdowns={breakdowns}
        breakdownResponseLimit={spec?.breakdownLimit || SERVER_BREAKDOWN_LIMIT}
        retentionSeriesList={retentionSeriesList}
        retentionLabels={retentionLabels}
        retentionCohorts={retentionCohorts}
        coveredRange={coveredRange}
        funnelSeriesData={funnelSeriesData}
        funnelResult={funnelResult}
        overTime={overTime}
        overTimeBefore={overTimeBefore}
        retentionLacks={totalsMissing(spec)}
        retentionResult={result.case === 'retention' ? result.value : undefined}
        resultSpec={spec}
        nameOf={nameOf}
        userFlow={userFlow}
        isHowOften={spec?.insightType === InsightType.HOW_OFTEN}
        howOften={result.case === 'howOften' ? result.value : undefined}
        isNewAndLost={spec?.insightType === InsightType.NEW_AND_LOST}
        newAndLost={result.case === 'newAndLost' ? result.value : undefined}
        isWeekdayHour={spec?.insightType === InsightType.WEEKDAY_HOUR}
        weekdayHour={result.case === 'weekdayHour' ? result.value : undefined}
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
        legendChosen={!!tile?.visualization?.legendPosition}
        showPieLabels={tile?.visualization?.hidePieLabels !== true}
        valueFormat={valueFormat}
        comparison={chartComparison}
        comparisonLabel={comparePrior ? compare?.label : undefined}
        comparisonEmpty={comparePrior && !!compare && 'empty' in compare}
        comparisonFailed={comparePrior && compare && 'error' in compare ? compare : undefined}
        onComparisonCaption={onComparisonCaption}
        band={band}
        onBandDrawn={onBandDrawn}
        usual={usual}
        counted={counted}
        onEndCaption={onEndCaption}
        emptyQualifier={emptyQualifier}
        unseen={unseen}
        mayLeave={countUnseen(trendSeries, draw, maybeUnseen)}
        alike={alike}
        movesOn={movesOn}
        spendHas={spendHas}
        readOnly={readOnly}
        awaitingEvent={specHasNoSubject(spec)}
        pending={pending}
        stale={!answersTileSpec}
        compact={compact}
        alone={alone}
        lightNumbers={lightMetrics}
        timeZone={timeZone}
      />
    </div>
  )
}
