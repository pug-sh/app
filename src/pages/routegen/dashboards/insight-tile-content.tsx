import { create, equals } from '@bufbuild/protobuf'
import { durationFromMs } from '@bufbuild/protobuf/wkt'
import { useAtomValue } from 'jotai'
import { createContext, type RefObject, use, useEffect, useMemo, useRef, useState } from 'react'
import type { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { type DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { queryInsights } from '@/api/insights-query'
import { insightsRPCAtom } from '@/api/rpc'
import type { EmptyQualifier } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { useEventNamer, useSavedEvents } from '@/hooks/use-saved-events'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import type { SeriesColor } from '@/lib/event-colors'
import { hasSavedEvent } from '@/lib/saved-events'
import { toProtoTimeRange } from '@/lib/timestamp'
import { shortestBars } from '../insights/bars'
import type { BandRange } from '../insights/charts'
import { AnnotationsProvider } from '../insights/charts/annotations-context'
import type { GivenFigure } from '../insights/charts/chart-figure'
import { PartLinksProvider } from '../insights/charts/part-links'
import type { EndCaption } from '../insights/charts/still-counting'
import type { CompareCaption } from '../insights/content'
import { drawnSpec, sentSpec, useTrendsDraw } from '../insights/formula-series'
import { isLimitOpen, withLimit, withWholeLimit } from '../insights/funnel-options'
import { resultFor } from '../insights/helpers'
import { mapSpecIncompleteReason } from '../insights/map'
import { boardBlockedReason } from '../insights/retention-days'
import { totalsMissing } from '../insights/retention-totals'
import { savedEventReason } from '../insights/saved-event-reason'
import { ofAllSessions } from '../insights/sessions'
import { topKSpecIncompleteReason } from '../insights/top-k'
import { userFlowSpecIncompleteReason } from '../insights/user-flow'
import { tileValueFormat } from '../insights/value-format'
import { boardRangeStart, weekdayHourRangeReason } from '../insights/weekday-hour-view'
import {
  buildComparisonQuery,
  type CompareTo,
  compareBlockedReason,
  compareToFromPeriod,
  drawsByBucket,
  drawsComparisonLine,
  formatCompareLabel,
  noDataText,
  untilNow,
} from './compare-query'
import { tileLimitReason } from './dashboard-filters'
import { InsightTileView } from './insight-tile-view'
import type { KpiCompare } from './kpi-tile'
import { getInitialGranularity, getProtoRange, specHasIncompleteNumericAggregation, specHasNoSubject } from './query'
import { ANY_AGE_MS, type AnswerAge, answerAge, endsNow, oldAfterMs, oldestAge, replaceIfOld } from './stored-answers'
import { drawnViewMode } from './tile-settings'
import { useTileEvents } from './use-tile-events'

type TileAnswer = ReturnType<typeof resultFor> & {
  age?: AnswerAge
  // Whether a Refresh asked for it, so that it isn't one that the server kept.
  isNew?: boolean
  // Until when it counts, if its window wasn't over.
  countedTo?: Date
  picked?: TimeRange
  filters?: readonly ActiveFilter[]
  figure?: GivenFigure
}

// The range picked for the answer on screen, which its query's was aligned from, its buckets, and its board's filters.
export type ShownAnswer = { range: TimeRange; granularity: Granularity; filters?: readonly ActiveFilter[] }

// What is usual for each hour, by the hour's start in ms, and the chart spec and picked range it was asked for.
export type UsualBand = { spec: InsightQuerySpec; range: TimeRange; hours: ReadonlyMap<number, BandRange> }

const sameEnds = (a: TimeRange, b: TimeRange) =>
  a.from.getTime() === b.from.getTime() && a.to.getTime() === b.to.getTime()

// Sets the range of the page a tile is on to one dragged across the tile's chart. A context, since the two are many
// components apart. A page without a range of its own to change leaves it out.
export const PageZoomContext = createContext<((range: TimeRange) => void) | undefined>(undefined)

// User-flow, top-k, map and session specs all carry no events: user-flow runs once its flow
// config is valid, top-k as soon as the ranking config is complete, map as soon as its measure
// resolves, and session (traffic-analytics) specs as soon as `spec.session` is present; the
// event-count gate would never let them run. A retention that adds up needs both of its events, and
// the property of a sum. Everything else needs at least one event and (for trends) a resolved
// numeric-aggregation property.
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
  return !specHasNoSubject(spec) && !specHasIncompleteNumericAggregation(spec) && !totalsMissing(spec)
}

export const DashboardInsightContent = ({
  tile,
  viewMode,
  query,
  filters,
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
  usual,
  usualComing = false,
  onBandDrawn,
  onUsualMatch,
  onEndCaption,
  emptyQualifier,
  spendHas,
  refreshes,
  onAnswerAge,
  onShown,
  onMissed,
  editing = false,
  findsStep = false,
  held = false,
}: {
  // Pass either a full DashboardTile (for dashboard pages, where threshold + compare
  // + viz options apply) or just a viewMode (for overview/static tiles).
  tile?: DashboardTile
  viewMode?: DashboardTileViewMode
  query: QueryRequest | undefined
  // A board's own, which `query` has in it. They only come back with the answer, in onShown.
  filters?: readonly ActiveFilter[]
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
  // Suppress the chart's value, average and peak summary row (forwarded to InsightTileView's hideSummary).
  hideSummary?: boolean
  seriesLabel?: string
  seriesColor?: SeriesColor
  onComparisonCaption?: (caption: CompareCaption | undefined) => void
  // Drawn as a band behind an area chart's line.
  usual?: UsualBand
  // One is expected and hasn't landed yet. An answer without a line waits for it, since a band makes it a line at 0.
  usualComing?: boolean
  // True while a band is on the chart. Needs a stable identity, as onComparisonCaption does.
  onBandDrawn?: (drawn: boolean) => void
  // Gets the `usual` that goes with the answer on the chart, and undefined while none does. Needs a stable identity too.
  onUsualMatch?: (usual: UsualBand | undefined) => void
  onEndCaption?: (caption: EndCaption | undefined) => void
  emptyQualifier?: EmptyQualifier
  spendHas?: readonly string[]
  // Set on a board, which takes stored answers. Its Refresh, or the tile's own, bumps it to run the tile again. The
  // Overview stays live.
  refreshes?: number
  // The oldest answer the tile shows, its comparison included.
  onAnswerAge?: (age: AnswerAge | undefined) => void
  // Gets undefined while no answer is up, as after a failure.
  onShown?: (shown: ShownAnswer | undefined) => void
  // On a board, runs the tile again, for an event that came in after its answer was made. With it, the tile says which
  // events haven't come in.
  onMissed?: () => void
  // Its board is, so nothing in the chart leads away from it.
  editing?: boolean
  // Its board looks for the step of its split (see useMissingSteps), so it waits, and says nothing of the one it has.
  findsStep?: boolean
  // The page hasn't scrolled near it, or its query isn't settled, so it asks for no answer yet, and looks as it does while
  // it waits for one. Held in here rather than mounted later, so that it knows of a Refresh that came before.
  held?: boolean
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
    // A Refresh resolves the tile's own range again, so a board without a range of its own moves to now too.
    [defaultTimeRange, timeRangeOverride, embeddedFromMs, embeddedToMs, refreshes],
  )
  const insightType = query?.spec?.insightType
  const effectiveGranularity = useMemo(
    () => shortestBars(insightType, granularityOverride ?? getInitialGranularity(query)),
    [insightType, granularityOverride, query],
  )

  // The window actually sent. Compare-vs-prior derives from this and not the raw range, so the two
  // periods stay equal-length and adjacent rather than overlapping by the flooring slice.
  const alignedTimeRange = useMemo(
    () => ({
      from: boardRangeStart(insightType, effectiveTimeRange, effectiveGranularity, timeZone),
      to: effectiveTimeRange.to,
    }),
    [insightType, effectiveTimeRange, effectiveGranularity, timeZone],
  )

  const drawnView = drawnViewMode(query?.spec, tile?.viewMode ?? viewMode)
  // The prior period shifts the aligned window, and names its unit off the unaligned one unless flooring outgrew it.
  const pairsBuckets = drawsComparisonLine(drawnView)
  const compareWindow = useMemo(
    () => ({
      queried: alignedTimeRange,
      selected: effectiveTimeRange,
      granularity: effectiveGranularity,
      timeZone,
      byBucket: pairsBuckets,
    }),
    [alignedTimeRange, effectiveTimeRange, effectiveGranularity, timeZone, pairsBuckets],
  )

  const isNumber = drawnView === DashboardTileViewMode.KPI
  const effectiveQuery = useMemo(() => {
    if (!query) return undefined
    const spec = query.spec && withWholeLimit(sentSpec(query.spec), effectiveTimeRange)
    return create(QueryRequestSchema, {
      ...query,
      spec: spec && isNumber ? ofAllSessions(spec) : spec,
      granularity: effectiveGranularity,
      timeRange: create(TimeRangeSchema, toProtoTimeRange(alignedTimeRange)),
    })
  }, [effectiveGranularity, effectiveTimeRange, alignedTimeRange, query, isNumber])

  // The Refresh each query last landed, so a Refresh runs the tile again until it lands, and only then.
  const mainRefreshes = useRef(refreshes)
  const comparisonRefreshes = useRef(refreshes)
  const answer = async (
    request: QueryRequest,
    askedRefreshes: RefObject<number | undefined>,
    signal: AbortSignal,
    show: (answer: TileAnswer) => void,
  ) => {
    // A comparison moves on with the day when its tile's window does.
    const live = endsNow(alignedTimeRange.to)
    const ask = async (maxAgeMs?: number) => {
      const sent = maxAgeMs === undefined ? request : { ...request, maxAge: durationFromMs(maxAgeMs) }
      const askedAt = new Date()
      const resp = await queryInsights(insightsRPC, sent, headers, signal)
      const age = answerAge(resp.computedAt, request.granularity, live, timeZone)
      // Leaves out a range that runs to now, which ends as it is asked for. The server keeps the period before one
      // ready and knows it by its length, so a shorter one would miss it.
      const countedTo = askedAt < alignedTimeRange.to ? (age?.computedAt ?? askedAt) : undefined
      return { ...resultFor(request, resp, { range: effectiveTimeRange, at: askedAt }), age, countedTo }
    }
    if (refreshes === undefined) return ask()
    if (askedRefreshes.current !== refreshes) {
      const fresh = await ask(0)
      askedRefreshes.current = refreshes
      return { ...fresh, isNew: true }
    }
    return replaceIfOld(await ask(ANY_AGE_MS), () => ask(oldAfterMs(request.granularity)), { signal, show })
  }

  // A tile over a limit, of a deleted saved event, or one that doesn't go with its board's granularity or range, sends
  // nothing, its comparison included: the server would refuse it.
  const savedSpec = tile?.content.case === 'insight' ? tile.content.value.spec : undefined
  const { events: savedEvents } = useSavedEvents(hasSavedEvent(query?.spec))
  const ofSaved = savedEventReason(query?.spec, savedEvents)
  const overLimit = useMemo(
    () =>
      tileLimitReason(savedSpec, query?.spec) ??
      boardBlockedReason(query?.spec, effectiveGranularity) ??
      weekdayHourRangeReason(insightType, alignedTimeRange),
    [savedSpec, query?.spec, insightType, effectiveGranularity, alignedTimeRange],
  )
  const limitReason = ofSaved?.reason ?? overLimit
  const canRun = !!effectiveQuery && !!headers && !limitReason && queryReady(effectiveQuery)
  const runs = canRun && !held
  const projectId = headers?.['x-project-id'] ?? ''
  const queryKey = stringifyQueryKey({
    prefix: queryKeyPrefix,
    projectId,
    query: effectiveQuery,
    refreshes,
  })
  const visualization = tile?.visualization
  const ownFigure = useMemo(
    () => ({ name: seriesLabel, format: tileValueFormat(visualization) }),
    [seriesLabel, visualization],
  )
  const { data, dataKey, error, retry, loading } = useDebouncedQuery<TileAnswer>(
    queryKey,
    async (signal, show) => {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      if (!effectiveQuery) throw new Error('Missing tile query')
      const tag = (shown: TileAnswer) => ({ ...shown, picked: effectiveTimeRange, filters, figure: ownFigure })
      return tag(await answer(effectiveQuery, mainRefreshes, signal, early => show(tag(early))))
    },
    { enabled: runs, debounceMs: 0 },
  )

  // A stored compare outlives a new split or a switch of view, so it stands only where the tile can draw it. It reads
  // the tile's own spec, as the query's has no formulas.
  const tileCompare = tile && !compareBlockedReason(tile.viewMode, query?.spec) ? tile.compare : undefined
  const compareSetting = compareTo ?? compareToFromPeriod(tileCompare)
  // A KPI is compared only as far as its figure counts, or today so far would read as a fall. While its window isn't
  // over, the comparison waits for the figure, since a stored one counts only up to when it was made.
  const answered = dataKey === queryKey
  const waitsForFigure = !pairsBuckets && !answered && alignedTimeRange.to.getTime() > Date.now()
  const countedTo = !pairsBuckets && answered ? data?.countedTo : undefined
  // The earlier dates can be more or fewer than these, for which the server would pick another limit. So they wait for
  // the one that this answer went by.
  const needsLimit = isLimitOpen(effectiveQuery?.spec)
  const limit =
    needsLimit && answered && data?.result.case === 'funnel' ? data.result.value.conversionWindow : undefined
  const comparisonQuery = useMemo(() => {
    const queried = countedTo ? untilNow(compareWindow.queried, countedTo.getTime()) : compareWindow.queried
    const query =
      effectiveQuery?.spec && limit
        ? { ...effectiveQuery, spec: withLimit(effectiveQuery.spec, limit) }
        : effectiveQuery
    return buildComparisonQuery(query, { ...compareWindow, queried }, compareSetting)
  }, [effectiveQuery, compareWindow, compareSetting, countedTo, limit])
  const comparisonQueryKey = stringifyQueryKey({
    prefix: `${queryKeyPrefix}::compare`,
    projectId,
    query: comparisonQuery,
    refreshes,
  })
  const {
    data: comparisonData,
    dataKey: comparisonDataKey,
    error: comparisonError,
    retry: retryComparison,
    loading: comparisonLoading,
  } = useDebouncedQuery<TileAnswer>(
    comparisonQueryKey,
    async (signal, show) => {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      if (!comparisonQuery) throw new Error('Missing comparison query')
      return answer(comparisonQuery, comparisonRefreshes, signal, show)
    },
    { enabled: runs && !!comparisonQuery && !waitsForFigure && (!needsLimit || !!limit), debounceMs: 0 },
  )

  const { unseen, maybeUnseen, alike } = useTileEvents({ answer: data, compared: comparisonData, loading, onMissed })

  useEffect(() => {
    onShown?.(data?.picked && { range: data.picked, granularity: data.granularity, filters: data.filters })
  }, [onShown, data])

  useEffect(() => {
    const age = oldestAge([data?.age, comparisonDataKey === comparisonQueryKey ? comparisonData?.age : undefined])
    onAnswerAge?.(age && { ...age, updating: loading || comparisonLoading })
  }, [onAnswerAge, data, comparisonData, comparisonDataKey, comparisonQueryKey, loading, comparisonLoading])

  // Gated on the query rather than the view mode, so both readers (the KPI delta and the dashed
  // chart series) get it, and neither can be handed a window that wasn't queried.
  const compare = useMemo<KpiCompare | undefined>(() => {
    if (compareSetting === 'off' || !comparisonQuery) return undefined
    const compareLabel = formatCompareLabel(compareWindow, compareSetting)
    if (comparisonError) return { error: true, label: compareLabel, retry: retryComparison }
    // Until both windows land: a comparison alone has no delta, and its fallback row is a different height.
    // Each hook keeps its last answer when the window changes, so an answer counts only under its own key:
    // a new range's comparison can land first, beside the old range's total.
    const currentAnswered = answered || error !== null
    if (!comparisonData || comparisonDataKey !== comparisonQueryKey || !currentAnswered) {
      return { pending: true, label: compareLabel }
    }
    const { result, granularity, fillRange, coveredRange } = comparisonData
    if (result.case === 'funnel') return { funnel: comparisonData, label: compareLabel }
    if (result.case !== 'trends') return undefined
    // Trends drop empty buckets, so a window without a single point held nothing. A point worth 0 is data.
    if (result.value.series.every(series => series.points.length === 0)) {
      return { empty: true, label: noDataText(compareSetting) }
    }
    return { series: [...result.value.series], label: compareLabel, granularity, fillRange, coveredRange }
  }, [
    comparisonQuery,
    comparisonError,
    retryComparison,
    comparisonData,
    comparisonDataKey,
    comparisonQueryKey,
    answered,
    error,
    compareWindow,
    compareSetting,
  ])

  const drawnGranularity = data?.granularity ?? effectiveGranularity
  const shownSpec = data?.spec ?? effectiveQuery?.spec
  const nameOf = useEventNamer(data?.eventNames)
  // The draw InsightTileView makes from these same specs, so a note keeps the formula the tile shows.
  const draw = useTrendsDraw(shownSpec, query?.spec, nameOf, answered)
  const noteChart = useMemo(() => drawnSpec(data?.spec, draw), [data?.spec, draw])
  // While another query loads, its notes tell of the answer still drawn. With none drawn, each goes by its own chart.
  const noteFigure = answered ? ownFigure : data?.figure
  const hasNoLine = data?.result.case === 'trends' && data.result.value.series.length === 0
  const [lastShown, setLastShown] = useState<UsualBand>()
  // Either answer to new filters or a new range can land first, so a band goes only behind the line it was asked for. Its
  // hours can't tell: a range that ends later can have the same ones, with more counted in the last.
  const usualShown = useMemo(() => {
    const goesWithAnswer = (band: UsualBand | undefined) =>
      band &&
      data?.spec &&
      data.picked &&
      equals(InsightQuerySpecSchema, band.spec, data.spec) &&
      sameEnds(band.range, data.picked)
    if (goesWithAnswer(usual)) return usual
    // A line at 0 is drawn from its band alone, so it keeps that one until the next answer.
    return hasNoLine && goesWithAnswer(lastShown) ? lastShown : undefined
  }, [usual, lastShown, hasNoLine, data?.spec, data?.picked])
  if (usualShown && usualShown !== lastShown) setLastShown(usualShown)

  useEffect(() => {
    onUsualMatch?.(usualShown)
  }, [onUsualMatch, usualShown])

  const waitsForUsual = usualComing && hasNoLine && !usualShown

  // Its notes are read over the window it draws: the drawn result's, so while another range loads they stay on the
  // buckets on screen. An Overview tile with no range picked keeps a window of its own, so no one window would match
  // every tile on the page. Tiles over one window share the read.
  return (
    <AnnotationsProvider
      range={data?.range ?? effectiveTimeRange}
      granularity={drawnGranularity}
      chartQuery={noteChart}
      figure={noteFigure}
      onZoom={zoomPage}
    >
      <PartLinksProvider spec={editing ? undefined : noteChart} range={data?.range}>
        <InsightTileView
          tile={tile}
          viewMode={viewMode}
          spec={shownSpec}
          tileSpec={query?.spec}
          answersTileSpec={answered}
          result={data?.result ?? { case: undefined, value: undefined }}
          eventNames={data?.eventNames}
          granularity={drawnGranularity}
          fillRange={data?.fillRange}
          coveredRange={data?.coveredRange}
          error={error}
          limitReason={findsStep ? undefined : limitReason}
          limitHint={ofSaved?.hint}
          pending={findsStep || (canRun && error === null && (data === undefined || waitsForUsual))}
          onRetry={retry}
          compare={compare}
          comparePrior={compareSetting !== 'off' && drawsByBucket(compareSetting, drawnGranularity)}
          compact={compact}
          kpiMetadata={kpiMetadata}
          lightMetrics={lightMetrics}
          hideSummary={hideSummary}
          seriesLabel={seriesLabel}
          seriesColor={seriesColor}
          onComparisonCaption={onComparisonCaption}
          usualHours={usualShown?.hours}
          onBandDrawn={onBandDrawn}
          counted={data?.counted}
          onEndCaption={onEndCaption}
          emptyQualifier={emptyQualifier}
          unseen={unseen}
          maybeUnseen={maybeUnseen}
          alike={alike}
          movesOn={data?.goesOn && !!data.picked?.label}
          spendHas={spendHas}
        />
      </PartLinksProvider>
    </AnnotationsProvider>
  )
}
