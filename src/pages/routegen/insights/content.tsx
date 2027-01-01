import { toJson } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Divide, TrendingUp } from 'lucide-react'
import { type ComponentProps, Fragment, memo, type ReactNode, Suspense, useEffect, useMemo, useState } from 'react'
import {
  AggregationType,
  type FunnelResult,
  type Granularity,
  type HowOftenResult,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  type NestedTotal,
  type NewAndLostResult,
  type RetentionResult,
  type RetentionSeries,
  TopKQuery_Dimension,
  type TopKRow,
  type WeekdayHourResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { EmptyQualifier } from '@/components/activity-map-view'
import { CookielessNote } from '@/components/cookieless-note'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import { type NameOf, nameUnlisted } from '@/lib/saved-events'
import { tsToDate, validDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { type Analysis, analysisLabel } from './analysis'
import { ignoresStep } from './breakdown-step'
import {
  AreaChart,
  BarChart,
  type ChartBand,
  type ChartComparison,
  type ChartPoint,
  DataTable,
  FunnelBreakdownView,
  FunnelChart,
  FunnelOverTime,
  type FunnelSeriesData,
  FunnelTimingChart,
  HowOftenChart,
  LineChart,
  NewAndLostChart,
  PieChart,
  RetentionCohort,
  RetentionSplits,
  RetentionTotals,
  SankeyChart,
  SummaryStats,
  SunburstChart,
  TopKList,
  WeekdayHourGrid,
} from './charts'
import { LaterStepLine } from './charts/later-step-line'
import { TreemapChart } from './charts/lazy-treemap'
import { NoIdAtStart, OncePerLine } from './charts/once-per-line'
import { buildRangeSeriesValues, valuesAddUp } from './charts/range-series-values'
import { retentionBuckets } from './charts/retention-buckets'
import type { EndCaption } from './charts/still-counting'
import { StillCountingLine } from './charts/still-counting-line'
import type { SummaryProps } from './charts/summary-stats'
import { EMPTY_ARRAY, type ViewMode, viewShowsRangeValues } from './constants'
import { CountryMap } from './country-map'
import { isChosen } from './event-rows'
import type { OverTime } from './funnel-points'
import { lacksSamples, type TimingPlot } from './funnel-timing'
import { hasFunnelData, stepName } from './helpers'
import { countryCountsFromTopKRows } from './map'
import { MapKey } from './map-key'
import { barsOf, hasPeople } from './new-and-lost'
import { DidYouMean, FillsByItself, NoneYet, NoneYetLine } from './none-yet'
import { NumbersAndChart } from './numbers-and-chart'
import { ignoresProperty, missingId, oncePerOf } from './once-per'
import { PathContent, type PathEdits } from './path-content'
import { hasValues, isOlderAnswer, startIsReturn, type totalsMissing } from './retention-totals'
import type { Counted } from './still-counting'
import { MAX_TREND_LINES, type Trends } from './trend'
import { pickedEvent, type SankeyGraph, sankeyIncompleteReason } from './user-flow'
import type { ChartUsual } from './usual-range'
import { formatValue, type ValueFormat } from './value-format'

const TREEMAP_HEIGHT = 'h-70 sm:h-88'
const SUNBURST_HEIGHT = 'h-88.75 @3xl:h-106'

// 'few' is a funnel's over time alone: whoever there was in the earlier period made no line.
export type CompareCaption = 'line' | 'empty' | 'few'

const compareText = (caption: CompareCaption) => {
  if (caption === 'few') return t`Too little data in the previous period for a line`
  return caption === 'empty' ? t`No data in the previous period` : t`Dashed line is the previous period`
}

const endText = (caption: EndCaption) =>
  caption === 'counting' ? t`Dotted end is still counting` : t`Dotted end is incomplete`

const likelyText = () => t`Shaded band is where the rate likely is, with so few people`

const UsualText = ({ caption, hint }: ChartUsual) => {
  if (!hint) return <span>{caption}</span>
  return (
    <Tooltip>
      <TooltipTrigger aria-description={hint} className="cursor-help text-left">
        {caption}
      </TooltipTrigger>
      <TooltipContent align="start">{hint}</TooltipContent>
    </Tooltip>
  )
}

// Reports from the caption's own slot rather than the top of InsightsContent, so the early returns
// above it unmount this and tell the caller for free; a boolean computed up there has to mirror
// each by hand, and silently captions error and empty states when it drifts.
const Captions = ({
  analysis,
  comparison,
  report,
  usual,
  end,
}: {
  // What each point holds, when that isn't its bucket's own value.
  analysis?: string
  comparison: CompareCaption | undefined
  report?: (caption: CompareCaption | undefined) => void
  // What a band behind the line is.
  usual?: ChartUsual
  end: EndCaption | undefined
}) => {
  useEffect(() => {
    if (!comparison) return
    report?.(comparison)
    return () => report?.(undefined)
  }, [report, comparison])
  // Each has an element of its own, or a page that a browser translates keeps the words of an earlier answer.
  const parts = [
    analysis && <span>{analysis}</span>,
    comparison && !report && <span>{compareText(comparison)}</span>,
    usual && <UsualText {...usual} />,
    end && <span>{endText(end)}</span>,
  ].filter(Boolean)
  if (parts.length === 0) return null
  return (
    <p className="shrink-0 text-xs text-faint">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          {part}
        </Fragment>
      ))}
    </p>
  )
}

// Reports from the same slot, for the same reason.
const BandReport = ({ report }: { report: (drawn: boolean) => void }) => {
  useEffect(() => {
    report(true)
    return () => report(false)
  }, [report])
  return null
}

export const CompareUnavailable = ({ label, retry }: { label: string; retry?: () => void }) => (
  <>
    <span>{t`Compare unavailable · ${label}`}</span>
    {retry ? (
      <>
        {' · '}
        <button type="button" className="text-link underline-offset-4 hover:underline" onClick={retry} data-retry>
          <Trans>Retry</Trans>
        </button>
      </>
    ) : null}
  </>
)

// The choropleth sizes to its container, and the page has no tile height to inherit, so it gets the same width-driven
// world frame the overview map panel uses.
const PAGE_MAP_FRAME = 'aspect-[1.2] max-h-[720px] w-full'

// A bucket with no value, as where a formula divides by zero, has as little to draw as a zero.
const hasValue = (value: number) => value !== 0 && !Number.isNaN(value)

export const InsightsContent = memo(function InsightsContent({
  instead,
  limitReason,
  limitHint,
  error,
  retry,
  unknownResultCase,
  resultCase,
  resultSeriesCount,
  isRetention,
  isTrends,
  isUserFlow,
  isHowOften = false,
  howOften,
  isNewAndLost = false,
  newAndLost,
  isWeekdayHour = false,
  weekdayHour,
  hasIncompleteNumericAggregation,
  chartData,
  tableData,
  points,
  analysis,
  trends,
  seriesNames,
  seriesColors,
  seriesParts,
  seriesAggregations,
  seriesTotals,
  lacksTotals = false,
  recorded,
  viewMode,
  nestedTotals = EMPTY_ARRAY,
  granularity,
  breakdowns,
  breakdownResponseLimit,
  retentionSeriesList,
  retentionLabels,
  retentionCohorts,
  coveredRange,
  funnelSeriesData,
  funnelResult,
  timingPlot,
  onTimingPlot,
  overTime,
  overTimeBefore,
  overTimeHelp,
  retentionLacks,
  retentionResult,
  resultSpec,
  nameOf = nameUnlisted,
  spendHas,
  readOnly,
  onCurrency,
  onFilterSpend,
  userFlow,
  pathEdits,
  hasSkippers,
  hideLegend,
  legendPosition,
  legendChosen = false,
  showPieLabels = true,
  valueFormat,
  comparison,
  comparisonLabel,
  comparisonEmpty = false,
  comparisonFailed,
  onComparisonCaption,
  band,
  onBandDrawn,
  usual,
  counted,
  onEndCaption,
  isMap = false,
  mapIncompleteReason = null,
  isTopK = false,
  topKRows = EMPTY_ARRAY,
  topKDimension = TopKQuery_Dimension.EVENT_KIND,
  topKProperty,
  topKMetric = AggregationType.TOTAL,
  topKOmitOthers = false,
  topKIncompleteReason = null,
  userFlowIncompleteReason = null,
  compact = false,
  alone = false,
  lightNumbers = false,
  emptyQualifier,
  unseen = EMPTY_ARRAY,
  mayLeave,
  alike,
  onTakeAlike,
  movesOn = false,
  awaitingEvent = false,
  pending = false,
  stale = false,
  timeZone: timeZoneProp,
}: {
  // In place of any chart, for a query that wasn't sent and has more to say than a reason.
  instead?: ReactNode
  // Why the query wasn't sent: it breaks a limit the server refuses on. Drawn before anything else, as a result
  // still held from an earlier query no longer answers this one.
  limitReason?: string | null
  // What helps, in a line below it.
  limitHint?: string
  error: string | null
  // Unset where nothing can ask again, as on a shared page.
  retry?: () => void
  unknownResultCase: boolean
  resultCase?: string
  resultSeriesCount: number
  isRetention: boolean
  isTrends: boolean
  isUserFlow: boolean
  isHowOften?: boolean
  howOften?: HowOftenResult
  isNewAndLost?: boolean
  newAndLost?: NewAndLostResult
  isWeekdayHour?: boolean
  weekdayHour?: WeekdayHourResult
  hasIncompleteNumericAggregation: boolean
  chartData: ChartPoint[]
  tableData?: ChartPoint[]
  // Each bucket's own values, where the chart draws their average or running total. The legend and a pie read these.
  points: ChartPoint[]
  // The averages and running totals are in chartData already.
  analysis?: Analysis
  // Set where the view draws trend lines and they are on.
  trends?: Trends
  seriesNames: string[]
  seriesColors: SeriesColor[]
  // What each series of a trends chart counts, for the links to it.
  seriesParts?: readonly ChartPart[]
  seriesAggregations: AggregationType[]
  seriesTotals?: (number | undefined)[]
  // The answer of a server too old for one of the measures, which counted its events instead.
  lacksTotals?: boolean
  // Whether the answer's rows have any value, hidden ones included (see drawTrends).
  recorded?: boolean
  viewMode: ViewMode
  // What a sunburst draws, in place of the series.
  nestedTotals?: readonly NestedTotal[]
  granularity: Granularity
  breakdowns: string[]
  breakdownResponseLimit: number
  retentionSeriesList: RetentionSeries[]
  retentionLabels: string[]
  retentionCohorts: RetentionSeries['cohorts']
  // The range the answer covers, whose end the columns of who came back run to.
  coveredRange?: TimeRange
  funnelSeriesData: FunnelSeriesData[]
  // The whole answer, which says what it counted once per.
  funnelResult?: FunnelResult
  // Draws how long its steps took instead, which the answer has to hold.
  timingPlot?: TimingPlot
  onTimingPlot?: (plot: TimingPlot) => void
  // The rate of each bucket, which the answer has where its question asked for them and the server knows them.
  overTime?: OverTime
  // The same of the earlier period.
  overTimeBefore?: OverTime
  // Set where a person can change the time to convert and the dates.
  overTimeHelp?: ComponentProps<typeof FunnelOverTime>['help']
  // What keeps a retention from being added up (see totalsMissing).
  retentionLacks?: ReturnType<typeof totalsMissing>
  // The whole answer, for a retention with values by position.
  retentionResult?: RetentionResult
  // What the answer was asked with: whether it has values by position, the words of their table, and what a chart of
  // one event is about.
  resultSpec?: InsightQuerySpec
  // Names its events, saved ones too.
  nameOf?: NameOf
  // What the event a sum is divided by is known to have. A shared dashboard leaves it out: its reader may not ask.
  spendHas?: readonly string[]
  // Whether nobody can change the chart from here, so it doesn't say what to change.
  readOnly?: boolean
  // Adds up one currency alone, where a person can change the chart.
  onCurrency?: (code: string) => void
  // Puts the filters on people on the event a sum is divided by too.
  onFilterSpend?: () => void
  // Built where the answer is, so that all who ask what of it is drawn get the same.
  userFlow?: SankeyGraph
  // What of a user flow can be changed in its chart. A tile has none.
  pathEdits?: PathEdits
  // Whether the funnel that led to a flow of people doesn't count all of them.
  hasSkippers?: boolean
  // Hides the shared series-summary legend. The traffic-analytics
  // main chart opts in via InsightTileView's hideSummary (summing per-bucket session averages is
  // meaningless there, and the stat cards already carry the accurate scalar).
  hideLegend?: boolean
  // Dashboard tiles explicitly choose top/bottom/right. Standalone insights retain their
  // established placement: above Cartesian/table views and below pies.
  legendPosition?: 'top' | 'bottom' | 'right'
  // Whether somebody picked that place, so a tile never moves the numbers beside its chart.
  legendChosen?: boolean
  // Pie-only display option. Labels remain available to assistive technology when hidden visually.
  showPieLabels?: boolean
  valueFormat?: ValueFormat
  // The compare-vs-prior window, drawn as a dashed reference series. Only the two line-shaped views
  // take it; bars and the table read the live series alone.
  comparison?: ChartComparison
  // What the earlier window is called. Known before it answers, so the change has its room from the start.
  comparisonLabel?: string
  // The earlier window answered and held no data. There is no line to draw, and the caption says why.
  comparisonEmpty?: boolean
  // The earlier window failed to load: there is no line, and Retry asks for it again.
  comparisonFailed?: { label: string; retry?: () => void }
  // Hands the caption up instead of drawing it, so a shell rendering around this can fold it into
  // its own footer. Passing it suppresses the caption here, and the identity has to be stable.
  // Silence means no caption: a caller seeds its own state empty, since nothing reports on a view
  // that never draws a comparison.
  onComparisonCaption?: (caption: CompareCaption | undefined) => void
  // The Overview's band of usual hours, drawn behind an area. The Overview says itself what it is.
  band?: ChartBand
  // True while a band is drawn. As with the caption, its identity has to be stable and silence means none.
  onBandDrawn?: (drawn: boolean) => void
  // The line's own usual range, drawn behind it, and what the captions say of it.
  usual?: ChartUsual
  // Which of the last buckets weren't over yet. Only the two line-shaped views and new and lost show it.
  counted?: Counted
  // Hands up what to say of them, where the chart has no room for it. As with the caption, its identity has to be
  // stable, and silence means nothing to say.
  onEndCaption?: (caption: EndCaption | undefined) => void
  // A map reads the same top-k rows, keyed by country. Dispatched on the insight type, so a map
  // never falls through to the ranked list its result shape would otherwise select.
  isMap?: boolean
  mapIncompleteReason?: string | null
  isTopK?: boolean
  topKRows?: TopKRow[]
  topKDimension?: TopKQuery_Dimension
  topKProperty?: string
  topKMetric?: AggregationType
  topKOmitOthers?: boolean
  topKIncompleteReason?: string | null
  // Why the user-flow query isn't running, when it isn't. Mirrors topKIncompleteReason.
  userFlowIncompleteReason?: string | null
  compact?: boolean
  // Whether it is compact, and still the one chart of its page.
  alone?: boolean
  lightNumbers?: boolean
  emptyQualifier?: EmptyQualifier
  // Which of its events haven't come in (see useUnseen).
  unseen?: readonly string[]
  // How many of its numbers may still turn out to be of such an event.
  mayLeave?: number
  // The event that somebody may have meant by such a one, and what puts it there instead.
  alike?: string
  onTakeAlike?: () => void
  // Whether its period moves on with the clock, as the last seven days do, so that what comes in next is in it too.
  movesOn?: boolean
  // A tile with no event never sends a request, so it must not claim to be loading.
  awaitingEvent?: boolean
  // No answer for this chart yet, and "No data yet" would read as one.
  pending?: boolean
  // The answer is an earlier query's: it stays up, but an empty one would read as this query's.
  stale?: boolean
  // Overrides the active project's zone; InsightTileView always passes the one it resolved.
  timeZone?: string
}) {
  // Bucket labels render in the project's reporting zone so they match the
  // server-computed bucket boundaries (the server buckets in this same zone).
  const projectTimeZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = timeZoneProp ?? projectTimeZone
  const [endCaption, setEndCaption] = useState<EndCaption>()
  // A board has a dozen charts, and a line under each would only repeat what the hover says.
  const saysEnd = !compact || alone
  const isOverTime = resultCase === 'funnel' && !!resultSpec?.includePoints
  // Only the line-shaped views draw the comparison, so only they may let it stand in for live data.
  const drawsLines = isOverTime || viewMode === 'line' || viewMode === 'area'
  const drawableComparison = drawsLines ? comparison : undefined
  const drawableBand = drawsLines ? (usual?.band ?? band) : undefined
  // A zero window still draws when the prior one isn't, or usually isn't: a collapse to zero is what both are for.
  const allZero =
    !recorded &&
    !chartData.some(d => d.values.some(hasValue)) &&
    !drawableComparison?.values.some(hasValue) &&
    !drawableBand?.ranges.some(range => range && (hasValue(range.low) || hasValue(range.high)))
  let compareCaption: CompareCaption | undefined
  if (drawableComparison) compareCaption = 'line'
  else if (drawsLines && comparisonEmpty) compareCaption = 'empty'
  // Cartesian charts keep a small readable floor. A pie must instead honor both dimensions of a
  // user-resized dashboard tile; forcing 120px can make its square SVG overflow and get clipped.
  const chartClassName = compact ? cn('h-full w-full', viewMode !== 'pie' && 'min-h-[120px]') : undefined
  const showsRangeValues = viewShowsRangeValues(viewMode)
  const collapsedValues = showsRangeValues
    ? buildRangeSeriesValues(points, seriesNames, seriesColors, seriesAggregations, seriesTotals)
    : EMPTY_ARRAY
  const hasNegativeRangeValue = collapsedValues.some(series => series.value < 0)
  const positiveRangeValues = collapsedValues.filter(
    ({ value }) => value > 0 && (viewMode === 'pie' || Number.isFinite(value)),
  )
  const rangeLegendData: ChartPoint[] =
    positiveRangeValues.length > 0
      ? [{ date: chartData[0]?.date ?? new Date(0), values: positiveRangeValues.map(series => series.value) }]
      : EMPTY_ARRAY
  const rangeLegendColors: SeriesColor[] = positiveRangeValues.map(series => ({
    line: series.color,
    fill: series.color,
    dot: series.color,
  }))
  // A cell is a whole range's number, so its legend adds nothing up. One of sessions is the average of its buckets
  // where the server sent no number, and says so there.
  const ofSessions = !!resultSpec?.session
  const averagesBuckets = ofSessions && seriesTotals?.some(total => total === undefined)
  const rangeLegendAggregation = averagesBuckets ? seriesAggregations[0] : AggregationType.TOTAL
  const rangeLegendAggregations = positiveRangeValues.map(() => rangeLegendAggregation)
  const resolvedLegendPosition = legendPosition ?? (showsRangeValues ? 'bottom' : 'top')

  const oncePer = oncePerOf(funnelResult)
  const isOlderFunnel =
    !!funnelResult && (ignoresProperty(resultSpec, funnelResult) || ignoresStep(resultSpec, funnelResult))
  const showUserFlow = isUserFlow || resultCase === 'userFlow'
  const byPosition = hasValues(resultSpec)
  // Kept with its answer: worked out again later, it could gain columns for the hours that have passed since.
  const buckets = useMemo(() => {
    const cohorts = byPosition ? [] : retentionSeriesList.flatMap(series => series.cohorts)
    return retentionBuckets(cohorts, granularity, timeZone, coveredRange)
  }, [byPosition, retentionSeriesList, granularity, timeZone, coveredRange])

  const emptyStateHint = () => {
    // A dashboard tile has no query above it, which is the whole reason userFlowIncompleteReason
    // exists, so the loading branch must not reintroduce the sentence that fix removed.
    if (showUserFlow) return compact ? t`Loading flow` : t`Adjust the query above to explore transitions`
    if (isTopK) return t`Loading ranking`
    if (retentionLacks) return t`Pick both events to start`
    if (!compact) return t`Pick an event above to start`
    return awaitingEvent ? t`Pick an event to start` : t`Loading chart`
  }

  const renderLoadingEmptyState = () => (
    <div
      className={
        compact
          ? 'flex flex-col items-center justify-center py-8 text-muted-foreground'
          : 'flex flex-col items-center justify-center py-20 text-muted-foreground'
      }
    >
      <TrendingUp className="w-10 h-10 mb-4 opacity-15" />
      <p className="text-sm font-medium mb-1">
        <Trans>No data yet</Trans>
      </p>
      <p className="text-xs">{emptyStateHint()}</p>
    </div>
  )

  const renderReason = (reason: string) => (
    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
      <TrendingUp className="w-10 h-10 mb-4 opacity-15" />
      <p className="text-center text-sm">{reason}</p>
    </div>
  )

  const renderSpendMissing = () => (
    <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
      <Divide className="w-10 h-10 mb-4 opacity-15" />
      <p className="text-sm font-medium mb-1">
        <Trans>Pick the event to divide by</Trans>
      </p>
      <p className="max-w-sm text-xs">
        <Trans>
          Any event with a number will do. For what your ads cost, send{' '}
          <span translate="no" className="font-mono">
            ad_spend
          </span>{' '}
          from your server, one per campaign and day.
        </Trans>
      </p>
    </div>
  )

  const compareFailedRow =
    drawsLines && comparisonFailed ? (
      <p className="shrink-0 text-xs text-muted-foreground">
        <CompareUnavailable label={comparisonFailed.label} retry={comparisonFailed.retry} />
      </p>
    ) : null

  // As tall as one event's line under its legend and figures, unless those are there already.
  const renderPending = (height = 'h-88.75') => {
    let size = 'h-full'
    if (!compact) size = isMap ? PAGE_MAP_FRAME : height
    return (
      <Skeleton className={cn('bg-muted-foreground/8', size)}>
        <span className="sr-only">
          <Trans>Loading</Trans>
        </span>
      </Skeleton>
    )
  }

  // Only visitors who accepted tracking can be ranked, so an empty list may be all the others. A tile has no room to
  // say so.
  const listsPeople = isTopK && topKDimension === TopKQuery_Dimension.USER && !compact

  // The paths of an event are empty where nobody did it, and visits where there was no event.
  const path = userFlow?.path
  const isOfEvent = path !== undefined && path.form !== 'start'
  const countsTransitions = showUserFlow && !path

  const emptyMessage = () => {
    if (listsPeople) return t`No people recorded in this period`
    if ((byPosition || path?.form === 'between') && !emptyQualifier) return t`Nobody did the first event in this period`
    if (isOfEvent && !emptyQualifier) return t`Nobody did this event in this period`
    if (emptyQualifier === 'both') {
      return countsTransitions
        ? t`No transitions recorded in this period under both this tile's filters and the dashboard's`
        : t`No events recorded in this period under both this tile's filters and the dashboard's`
    }
    if (emptyQualifier === 'dashboard') {
      return countsTransitions
        ? t`No transitions recorded in this period under the dashboard filters`
        : t`No events recorded in this period under the dashboard filters`
    }
    return countsTransitions ? t`No transitions recorded in this period` : t`No events recorded in this period`
  }

  // A funnel, a retention and paths go from one event, so without another one they still have something to draw.
  const firstEvent = isRetention || resultCase === 'funnel' ? resultSpec?.events[0]?.event : undefined
  const beginsWith = (showUserFlow ? pickedEvent(resultSpec?.userFlow) : firstEvent)?.kind
  const waits = unseen.length > 0 && (beginsWith === undefined || unseen.includes(beginsWith))

  const renderWaiting = () => (
    <>
      <p className="text-center text-sm wrap-anywhere">
        <NoneYet unseen={unseen} nameOf={nameOf} />
      </p>
      {alike && (
        <p className="text-center text-xs wrap-anywhere">
          <DidYouMean name={alike} onTake={onTakeAlike} />
        </p>
      )}
      {!alike && movesOn && (
        <p className="text-center text-xs text-faint">
          <FillsByItself unseen={unseen} />
        </p>
      )}
    </>
  )

  // An empty period is where the previous one matters most, so a failed one is said here too.
  const renderNoEvents = () => {
    if (stale) return renderPending()
    return (
      <div
        className={
          compact
            ? 'flex h-full min-h-32 flex-col items-center justify-center gap-1 text-muted-foreground'
            : 'flex h-48 flex-col items-center justify-center gap-1 text-muted-foreground'
        }
      >
        {waits ? renderWaiting() : <p className="text-center text-sm">{emptyMessage()}</p>}
        {listsPeople && !waits && <CookielessNote className="text-center" />}
        {compareFailedRow}
      </div>
    )
  }

  const renderTruncationNotice = (count: number) => {
    if (breakdowns.length === 0 || count < breakdownResponseLimit) return null
    return (
      <p className="text-xs text-muted-foreground mt-2">
        {t`Showing top ${breakdownResponseLimit}. Additional breakdown values may be hidden.`}
      </p>
    )
  }

  const noneYetLine = (lines: 1 | 2) =>
    unseen.length > 0 ? (
      <NoneYetLine
        unseen={unseen}
        nameOf={nameOf}
        alike={alike}
        onTake={onTakeAlike}
        lines={compact ? lines : undefined}
      />
    ) : null
  const withNoneYet = (chart: ReactNode) => {
    if (unseen.length === 0) return chart
    return (
      <div className={compact ? 'flex h-full min-h-0 flex-col' : undefined}>
        <div className={compact ? 'min-h-0 flex-1' : undefined}>{chart}</div>
        {noneYetLine(2)}
      </div>
    )
  }

  const trendLines = seriesNames.length <= MAX_TREND_LINES ? trends : undefined
  // A table lists the buckets of an empty period too.
  const drawsNothing = allZero && !(viewMode === 'table' && tableData)

  const renderChart = () => {
    if (viewMode === 'treemap') {
      if (hasNegativeRangeValue) return renderReason(t`Treemaps require non-negative values`)
      if (positiveRangeValues.length === 0) {
        return allZero ? renderNoEvents() : renderReason(t`No positive values to draw in this period`)
      }
      return (
        // The legend below would touch the cells.
        <div className="pb-4">
          <Suspense fallback={renderPending(TREEMAP_HEIGHT)}>
            <TreemapChart
              values={positiveRangeValues}
              addsUp={valuesAddUp(collapsedValues, seriesAggregations)}
              valueFormat={valueFormat}
              className={TREEMAP_HEIGHT}
            />
          </Suspense>
        </div>
      )
    }
    if (drawsNothing) return renderNoEvents()
    if (viewMode === 'line')
      return (
        <LineChart
          data={chartData}
          seriesNames={seriesNames}
          seriesColors={seriesColors}
          seriesParts={seriesParts}
          granularity={granularity}
          valueFormat={valueFormat}
          timeZone={timeZone}
          comparison={drawableComparison}
          band={drawableBand}
          goals={analysis?.goals}
          trends={trendLines}
          counted={counted}
          onEndCaption={onEndCaption ?? (saysEnd ? setEndCaption : undefined)}
          className={chartClassName}
        />
      )
    if (viewMode === 'area')
      return (
        <AreaChart
          data={chartData}
          seriesNames={seriesNames}
          seriesColors={seriesColors}
          seriesParts={seriesParts}
          granularity={granularity}
          valueFormat={valueFormat}
          timeZone={timeZone}
          comparison={drawableComparison}
          band={drawableBand}
          takesBand={!!onBandDrawn}
          goals={analysis?.goals}
          trends={trendLines}
          counted={counted}
          onEndCaption={onEndCaption ?? (saysEnd ? setEndCaption : undefined)}
          className={chartClassName}
        />
      )
    if (viewMode === 'table')
      return (
        <DataTable
          data={tableData ?? chartData}
          seriesNames={seriesNames}
          seriesColors={seriesColors}
          granularity={granularity}
          timeZone={timeZone}
          valueFormat={valueFormat}
          compact={compact}
        />
      )
    if (viewMode === 'pie')
      return (
        <PieChart
          data={points}
          seriesNames={seriesNames}
          seriesColors={seriesColors}
          aggregations={seriesAggregations}
          totals={seriesTotals}
          compact={compact}
          showLabels={showPieLabels}
          valueFormat={valueFormat}
          className={chartClassName}
        />
      )
    return (
      <BarChart
        data={chartData}
        seriesNames={seriesNames}
        seriesColors={seriesColors}
        seriesParts={seriesParts}
        granularity={granularity}
        timeZone={timeZone}
        stacked={viewMode === 'bar-stacked'}
        percentStack={analysis?.percentStack}
        valueFormat={valueFormat}
        goals={analysis?.goals}
        trends={trendLines}
        className={chartClassName}
      />
    )
  }

  const renderFunnelContent = () => {
    if (isOlderFunnel) return renderReason(t`This server doesn't support this kind of chart yet`)
    const nameOfStep = (step: number) => nameOf(resultSpec?.events[step]?.event?.kind ?? '') || stepName(step + 1)
    const missing = oncePer && missingId(oncePer, funnelSeriesData)
    if (oncePer && missing?.case === 'start') {
      if (stale) return renderPending()
      return <NoIdAtStart property={oncePer.property} event={nameOfStep(0)} compact={compact} />
    }
    // By a property, an answer without a try has no series either.
    if (!oncePer && funnelSeriesData.length === 0) return renderLoadingEmptyState()
    if (!hasFunnelData(funnelSeriesData)) return renderNoEvents()

    const oncePerLine = oncePer && (
      <OncePerLine
        property={oncePer.property}
        missing={missing}
        nameOf={nameOfStep}
        short={compact && !alone}
        saysHow={!compact}
      />
    )

    if (isOverTime) {
      if (!overTime) return renderReason(t`This server doesn't support this kind of chart yet`)
      const overTimeBody = (
        <>
          {oncePerLine}
          {overTime.lines.length > 0 ? (
            <FunnelOverTime
              overTime={overTime}
              granularity={granularity}
              timeZone={timeZone}
              oncePer={oncePer?.property}
              comparedTo={comparisonLabel}
              before={overTimeBefore}
              showsTrend={analysis?.trendLine}
              goals={analysis?.goals}
              compact={compact}
              help={overTimeHelp}
              onEndCaption={onEndCaption ?? (saysEnd ? setEndCaption : undefined)}
              captions={({ hasBand, comparison }) => (
                <>
                  <Captions
                    comparison={comparison}
                    report={onComparisonCaption}
                    usual={hasBand && saysEnd ? { caption: likelyText() } : undefined}
                    end={endCaption}
                  />
                  {compareFailedRow}
                </>
              )}
            />
          ) : (
            <LaterStepLine series={funnelSeriesData} />
          )}
          {renderTruncationNotice(overTime.lines.length)}
        </>
      )
      return withNoneYet(compact ? <div className="flex h-full min-h-0 flex-col">{overTimeBody}</div> : overTimeBody)
    }

    const until = validDate(tsToDate(funnelResult?.finalTime))
    const whatItCounts = (
      <>
        {oncePerLine}
        {until && <StillCountingLine until={until} timeZone={timeZone} />}
      </>
    )

    const parts = funnelSeriesData.filter(({ neverGotTo }) => !neverGotTo)
    if (timingPlot) {
      if (lacksSamples(parts)) return renderReason(t`This server doesn't support this kind of chart yet`)
      return withNoneYet(
        <>
          {whatItCounts}
          {parts.length > 0 ? (
            <FunnelTimingChart
              series={parts}
              hasBreakdown={breakdowns.length > 0}
              plot={timingPlot}
              onPlotChange={plot => onTimingPlot?.(plot)}
            />
          ) : (
            <LaterStepLine series={funnelSeriesData} />
          )}
          {renderTruncationNotice(parts.length)}
        </>,
      )
    }

    if (breakdowns.length > 0) {
      const breakdownBody = (
        <>
          {whatItCounts}
          <FunnelBreakdownView series={funnelSeriesData} oncePer={oncePer} />
          {renderTruncationNotice(parts.length)}
        </>
      )
      if (!compact) return withNoneYet(breakdownBody)
      return withNoneYet(<div className="h-full min-h-0 overflow-y-auto overflow-x-hidden">{breakdownBody}</div>)
    }

    const funnelBody = (
      <>
        {whatItCounts}
        <FunnelChart series={funnelSeriesData} compact={compact} oncePer={oncePer} />
      </>
    )
    return withNoneYet(compact ? <div className="flex h-full min-h-0 flex-col">{funnelBody}</div> : funnelBody)
  }

  const renderUserFlowContent = () => {
    if (userFlowIncompleteReason) {
      return (
        <div
          className={
            compact ? 'flex h-full min-h-32 items-center justify-center' : 'flex h-48 items-center justify-center'
          }
        >
          <p className="text-sm text-muted-foreground">{userFlowIncompleteReason}</p>
        </div>
      )
    }
    if (!userFlow) return renderLoadingEmptyState()
    if (userFlow.isOlderAnswer) return renderReason(t`This server doesn't support this kind of chart yet`)
    if (path?.total === 0) return renderNoEvents()
    if (path) {
      return withNoneYet(
        <PathContent
          flow={userFlow}
          path={path}
          compact={compact}
          timeZone={timeZone}
          edits={pathEdits}
          hasSkippers={hasSkippers}
          pending={stale ? renderPending() : undefined}
        />,
      )
    }

    // Ask the built graph, not the response: buildSankeyData drops links whose endpoints don't
    // resolve, whose count isn't positive, or that don't advance exactly one step, so a non-empty
    // response can still have nothing to draw. Guarding on the raw count let that case fall
    // through to a chart with no chart in it.
    const degraded = sankeyIncompleteReason(userFlow)
    if (userFlow.links.length === 0) {
      // "No transitions recorded in this period" is only true when the server sent none. Saying it
      // over transitions we merely failed to read tells the reader their sessions are single-event
      // bounces: a wrong, actionable conclusion, and the worst thing this chart can claim.
      if (!degraded) return renderNoEvents()
      return (
        <div
          className={
            compact
              ? 'flex h-full min-h-32 items-center justify-center text-muted-foreground'
              : 'flex h-48 items-center justify-center text-muted-foreground'
          }
        >
          <p className="max-w-xs text-center text-sm">{t`This flow could not be drawn: ${degraded}`}</p>
        </div>
      )
    }

    return (
      <>
        <SankeyChart data={userFlow} className={compact ? 'h-full min-h-[120px] w-full' : undefined} />
        {/* The chart is internally consistent about numbers that understate, so there is nothing in
            it to be suspicious of. Same slot and treatment as the breakdown truncation notice. */}
        {degraded ? <p className="mt-2 text-xs text-muted-foreground">{degraded}</p> : null}
      </>
    )
  }

  const renderTopKContent = () => {
    if (topKIncompleteReason) return renderReason(topKIncompleteReason)
    if (topKRows.length > 0) {
      return (
        <TopKList
          rows={topKRows}
          dimension={topKDimension}
          property={topKProperty}
          metric={topKMetric}
          omitOthers={topKOmitOthers}
          compact={compact}
          valueFormat={valueFormat}
        />
      )
    }
    if (resultCase === 'topK') return renderNoEvents()
    return renderLoadingEmptyState()
  }

  const renderMapContent = () => {
    if (mapIncompleteReason) return renderReason(mapIncompleteReason)
    const countries = countryCountsFromTopKRows(topKRows)
    if (waits && resultCase === 'topK' && countries.length === 0) return renderNoEvents()
    const map = (
      <CountryMap
        countries={countries}
        loading={stale || resultCase !== 'topK'}
        error={null}
        retry={retry}
        emptyQualifier={emptyQualifier}
        formatCount={count => formatValue(count, valueFormat, 'full')}
        className={cn('relative', compact ? 'h-full min-h-0 overflow-hidden' : PAGE_MAP_FRAME)}
      />
    )
    if (!compact) return map
    return (
      <div className="@container flex h-full min-h-0 gap-4">
        <div className="relative min-w-0 flex-1">{map}</div>
        <MapKey countries={countries} valueFormat={valueFormat} />
      </div>
    )
  }

  const renderRetentionTotals = (spec: InsightQuerySpec) => {
    if (!retentionResult || isOlderAnswer(retentionResult, spec))
      return renderReason(t`This server doesn't support this kind of chart yet`)
    return (
      <RetentionTotals
        result={retentionResult}
        spec={spec}
        granularity={granularity}
        timeZone={timeZone}
        compact={compact}
        spendHas={spendHas}
        readOnly={readOnly}
        onCurrency={onCurrency}
        onFilterSpend={onFilterSpend}
      />
    )
  }

  const renderRetentionContent = () => {
    if (retentionLacks === 'property') return renderReason(t`Pick the property to add up`)
    if (retentionLacks === 'spend') return renderSpendMissing()
    if (retentionLacks || retentionSeriesList.length === 0) return renderLoadingEmptyState()
    if (resultSpec && byPosition) return withNoneYet(renderRetentionTotals(resultSpec))
    if (breakdowns.length > 0) {
      const splits = (
        <div className="space-y-6 mt-2">
          <RetentionSplits
            seriesList={retentionSeriesList}
            labels={retentionLabels}
            buckets={buckets}
            granularity={granularity}
            timeZone={timeZone}
            startIsReturn={startIsReturn(resultSpec)}
            compact={compact}
          />
          {renderTruncationNotice(retentionSeriesList.length)}
        </div>
      )
      if (!compact) return withNoneYet(splits)
      return withNoneYet(<div className="h-full min-h-0 overflow-y-auto overflow-x-hidden">{splits}</div>)
    }
    if (retentionCohorts.length === 0) return resultCase === 'retention' ? renderNoEvents() : renderLoadingEmptyState()
    return withNoneYet(
      <RetentionCohort
        cohorts={retentionCohorts}
        buckets={buckets}
        granularity={granularity}
        timeZone={timeZone}
        startIsReturn={startIsReturn(resultSpec)}
        compact={compact}
      />,
    )
  }

  const renderHowOften = () => {
    if (hasIncompleteNumericAggregation) return renderReason(t`Select a property to run this aggregation`)
    if (!howOften || !resultSpec) return renderLoadingEmptyState()
    if (howOften.ranges.length === 0) return renderNoEvents()
    return <HowOftenChart result={howOften} spec={resultSpec} valueFormat={valueFormat} compact={compact} />
  }

  const renderNewAndLost = () => {
    if (!newAndLost || !resultSpec) return renderLoadingEmptyState()
    if (!hasPeople(barsOf(newAndLost))) return renderNoEvents()
    const event = resultSpec.events[0]?.event
    return (
      <NewAndLostChart
        result={newAndLost}
        name={event?.kind ?? ''}
        ofAnyEvent={!isChosen(event)}
        timeZone={timeZone}
        countedAt={counted?.at}
        compact={compact}
      />
    )
  }

  const renderWeekdayHour = () => {
    if (!weekdayHour || !resultSpec) return renderLoadingEmptyState()
    const over = weekdayHour.hours.filter(({ hourCount }) => hourCount > 0)
    if (over.length === 0) return stale ? renderPending() : renderReason(t`No full hour in this time range yet`)
    if (over.every(({ value }) => value === 0)) return renderNoEvents()
    return (
      <WeekdayHourGrid
        result={weekdayHour}
        spec={resultSpec}
        nameOf={nameOf}
        valueFormat={valueFormat}
        compact={compact}
      />
    )
  }

  const renderSunburst = () => {
    if (resultCase !== 'trends') return renderLoadingEmptyState()
    if (nestedTotals.length > 0) {
      return <SunburstChart rows={nestedTotals} breakdowns={breakdowns} valueFormat={valueFormat} compact={compact} />
    }
    // An older server sends the lines that it always has.
    return resultSeriesCount > 0
      ? renderReason(t`This server doesn't support this kind of chart yet`)
      : renderNoEvents()
  }

  if (instead) return instead

  // A tile says it in text alone, as it does when nothing was recorded: an icon there pushes a long reason out of a
  // narrow tile.
  if (limitReason) {
    return (
      <div
        className={
          compact
            ? 'flex h-full min-h-32 flex-col items-center justify-center text-muted-foreground'
            : 'flex flex-col items-center justify-center py-16 text-muted-foreground'
        }
      >
        {compact ? null : <TrendingUp className="w-10 h-10 mb-4 opacity-15" />}
        <p className="max-w-sm text-center text-sm">{limitReason}</p>
        {limitHint && <p className="mt-1 text-center text-xs">{limitHint}</p>}
      </div>
    )
  }

  if (pending) return renderPending(viewMode === 'sunburst' ? SUNBURST_HEIGHT : undefined)

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <TrendingUp className="w-10 h-10 mb-4 opacity-15" />
        <p className="text-sm font-medium mb-1">{error}</p>
        {retry ? (
          <Button variant="outline" size="sm" className="mt-2" onClick={retry} data-retry>
            <Trans>Retry</Trans>
          </Button>
        ) : null}
      </div>
    )
  }

  if (unknownResultCase) return renderReason(t`Unsupported result type`)

  // A funnel by a property says itself why it has none, or that the server is too old for it.
  const needsSeries = resultCase === 'retention' || (resultCase === 'funnel' && !oncePer && !isOlderFunnel)
  if (needsSeries && resultSeriesCount === 0) return renderNoEvents()

  if (showUserFlow) return renderUserFlowContent()
  if (isMap) return renderMapContent()
  if (isTopK) return renderTopKContent()
  if (isRetention) return renderRetentionContent()
  if (isHowOften) return renderHowOften()
  if (isNewAndLost) return renderNewAndLost()
  if (isWeekdayHour) return renderWeekdayHour()
  if (!isTrends) return renderFunnelContent()
  if (hasIncompleteNumericAggregation) return renderReason(t`Select a property to run this aggregation`)
  if (lacksTotals) return renderReason(t`This server doesn't support this kind of chart yet`)
  if (viewMode === 'sunburst') return renderSunburst()
  if (resultCase === 'trends' && resultSeriesCount === 0) return renderNoEvents()

  if (chartData.length > 0 || (viewMode === 'treemap' && collapsedValues.length > 0)) {
    const legendHidden = hideLegend || hasNegativeRangeValue
    const summary: SummaryProps = {
      series: showsRangeValues ? positiveRangeValues.map(series => series.name) : seriesNames,
      data: showsRangeValues ? rangeLegendData : points,
      seriesColors: showsRangeValues ? rangeLegendColors : seriesColors,
      aggregations: showsRangeValues ? rangeLegendAggregations : seriesAggregations,
      totals: showsRangeValues ? undefined : seriesTotals,
      ofSessions,
      compact,
      alone,
      showSeriesNames: showsRangeValues || breakdowns.length > 0,
      lightNumbers,
      valueFormat,
      granularity,
      comparedTo: drawsLines ? comparisonLabel : undefined,
      change: drawableComparison?.change,
      trends,
    }
    const chart = (
      <div className={compact ? cn('h-full min-w-0 flex-1', alone ? 'min-h-45' : 'min-h-0') : 'min-w-0'}>
        {renderChart()}
      </div>
    )
    const underChart = (
      <>
        {/* Its chart keeps a readable height in the smallest tile. */}
        {drawsNothing ? null : noneYetLine(1)}
        {allZero ? null : (
          <Captions
            analysis={analysis && !showsRangeValues ? analysisLabel(analysis, granularity) : undefined}
            comparison={compareCaption}
            report={onComparisonCaption}
            usual={drawsLines ? usual : undefined}
            end={endCaption}
          />
        )}
        {drawableBand && !allZero && onBandDrawn ? <BandReport report={onBandDrawn} /> : null}
        {allZero ? null : compareFailedRow}
      </>
    )

    const isRight = !legendHidden && resolvedLegendPosition === 'right'
    if (compact && !alone && !isRight) {
      // A table needs the width for its columns, and so do bars next to each other, or those of one day run into the
      // next.
      const needsWidth = viewMode === 'table' || viewMode === 'bar-grouped'
      return (
        <NumbersAndChart
          summary={legendHidden ? undefined : summary}
          chart={chart}
          below={resolvedLegendPosition === 'bottom'}
          canStandBeside={!legendChosen && !needsWidth}
          // Nobody can tell its parts without their names.
          shrinks={viewMode === 'pie'}
          // By content, since a Refresh can build the same query anew.
          question={JSON.stringify([
            resultSpec && toJson(InsightQuerySpecSchema, resultSpec),
            viewMode,
            analysis,
            valueFormat,
          ])}
          mayLeave={mayLeave}
          placeholder={renderPending()}
        >
          {underChart}
        </NumbersAndChart>
      )
    }

    // Alone on a page, the chart keeps its room: a legend that is too long for the rest scrolls. A legend's last line
    // reaches 2px out of its box, and without the padding every one would scroll by those.
    const legend = () =>
      alone ? (
        <div className="-mb-0.5 min-h-0 overflow-y-auto pb-0.5">
          <SummaryStats {...summary} />
        </div>
      ) : (
        <SummaryStats {...summary} />
      )
    return (
      <div className={compact ? 'flex h-full min-h-0 flex-col gap-3' : undefined}>
        {isRight ? (
          <div
            className={cn(
              // Position is an explicit display choice, so it must not change as the tile is
              // resized. Both tracks may shrink: the chart fits its available rectangle and the
              // legend truncates/scrolls instead of forcing itself below the chart.
              'grid min-h-0 min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4',
              compact && 'h-full flex-1',
            )}
            data-legend-position="right"
          >
            {chart}
            <div className={cn('min-h-0 min-w-0', compact && 'h-full overflow-y-auto')}>
              <SummaryStats {...summary} />
            </div>
          </div>
        ) : (
          <>
            {legendHidden || resolvedLegendPosition !== 'top' ? null : legend()}
            {chart}
            {legendHidden || resolvedLegendPosition !== 'bottom' ? null : legend()}
          </>
        )}
        {underChart}
      </div>
    )
  }

  return renderLoadingEmptyState()
})
