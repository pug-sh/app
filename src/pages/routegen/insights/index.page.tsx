import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { BarChart3, Clock, Download, History, Loader2, TrendingUp } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackEvent, trackFeature } from '@/analytics/pug'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { VisualizationOptionsSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  RetentionMeasure,
  SessionMetric,
  TrendSeriesSchema,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { useCan } from '@/auth/can'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { BreakdownBuilder, BreakdownChip, EventFilterBar, FilterBuilder, FilterChip } from '@/components/event-filters'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { useSentProperties } from '@/components/event-filters/hooks'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import IncludeCookielessToggle from '@/components/include-cookieless-toggle'
import Page from '@/components/layout/page'
import { SECTION_LABELS } from '@/components/layout/sections'
import NoProject from '@/components/no-project'
import { OptionChip } from '@/components/option-chip'
import { ShareChartButton } from '@/components/share-chart-button'
import { Button } from '@/components/ui/button'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeProjectAtom, activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { type EventFilterEntry, useEventFilters } from '@/hooks/use-event-filters'
import {
  BREAKDOWN_MAX,
  BREAKDOWN_RESPONSE_LIMIT,
  readFilterQueryParams,
  readIncludeBotsParam,
  writeFilterQueryParams,
  writeIncludeBotsParam,
} from '@/hooks/use-filter-query-params'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { useKeptPage } from '@/hooks/use-kept-page'
import { useEventNamer, useSavedEvents } from '@/hooks/use-saved-events'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { useStable, useUnseen } from '@/hooks/use-unseen'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { DEFAULT_INSIGHTS_RANGE, fmtDateRange, refreshTimeRange } from '@/lib/date-presets'
import { getSeriesColor } from '@/lib/event-colors'
import { eventMeantBy } from '@/lib/event-names'
import { clampGranularity, clampRange, granularityDisabledReason } from '@/lib/granularity'
import { formatWholeSpan, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { forgetSkippers, openedWithSkippers } from '@/lib/page-entry'
import { limitReached, limitViolation, QUERY_LIMITS, splitsByLastStep } from '@/lib/query-limits'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { toProtoTimeRange } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { compareBlockedReason } from '../dashboards/compare-query'
import { buildInsightSpec } from '../dashboards/query'
import { isDashboardView, tileViewModeFor } from '../dashboards/tile-settings'
import { fetchFilterSchemaAtom, filterSchemaAtom, filterSchemaErrorAtom } from '../events/filter-schema.atoms'
import { AddToDashboardButton } from './add-to-dashboard-button'
import { tileAnalysis, VIEW_ANALYSIS } from './analysis'
import { AnalysisMenu } from './analysis-controls'
import { barsBlockedReason, barsOver, firstBar, hasNoBars } from './bars'
import { ignoresStep, openedStep, useBreakdownStep } from './breakdown-step'
import { BreakdownStepChip } from './breakdown-step-chip'
import { ChartMenu } from './chart-menu'
import { AnnotationsProvider } from './charts/annotations-context'
import { NotesControl } from './charts/notes-control'
import { NotesPrint } from './charts/notes-print'
import { NotesTimeline } from './charts/notes-timeline'
import { PartLinksProvider } from './charts/part-links'
import { ColumnsMenu } from './columns-menu'
import {
  EMPTY_ARRAY,
  EMPTY_RESULT,
  eventCapNotice,
  eventCapReason,
  eventEntryCap,
  GRANULARITY_VALUES,
  getPageDescription,
  granularities,
  INSIGHT_TYPE_VALUES,
  insightTypes,
  isIncompleteNumericAggregation,
  measureKinds,
  viewDrawsNotes,
  viewModes,
  viewShowsRangeValues,
} from './constants'
import { InsightsContent } from './content'
import { InsightsRowAggregationControls } from './controls'
import { cookielessAffectsQuery, cookielessBlockedReason, isPersonBasedInsight } from './cookieless'
import {
  downloadCsv,
  funnelCsv,
  howOftenCsv,
  mapCsv,
  nestedTotalsCsv,
  newAndLostCsv,
  overTimeCsv,
  retentionCsv,
  topKCsv,
  trendsCsv,
  userFlowCsv,
  weekdayHourCsv,
} from './csv-export'
import { drawnEvents, usualEvents } from './drawn-events'
import { askedRows, rowMeasure, rowsFor, rowsMeasure, takesAnyEvent, takesSavedEvents } from './event-rows'
import { AddFormulaButton, FormulaRows, RowVisibilityToggle } from './formula-editor'
import {
  drawnSpec,
  drawTrends,
  sentSpec,
  type TrendsDraw,
  useTrendsDraw,
  withFormulas,
  withoutUnseen,
} from './formula-series'
import { useFormulas, writtenFormulas } from './formula-state'
import { FunnelControls } from './funnel-controls'
import { conversionWindowFromSeconds, durationSeconds, wholePeriodLimit } from './funnel-options'
import { hasRate } from './funnel-points'
import { toFunnelSeriesData } from './funnel-series'
import { drawsTimes, type TimingPlot } from './funnel-timing'
import {
  breakdownLabel,
  canShareInsight,
  disambiguateLabels,
  eventRowColors,
  hasFunnelData,
  isUnknownCase,
  resultFor,
  seriesName,
  shareCardTitle,
  sortTrendSeries,
} from './helpers'
import { LastStepSplit } from './last-step-split'
import { formatOnly, isMeasuredAs, isSameLook, type Look, lookOf, measuresOf, withOptions, withoutFormat } from './look'
import { buildMapQuery, countryCountsFromTopKRows, DEFAULT_MAP, mapIncompleteReason } from './map'
import { MapControls } from './map-controls'
import { lacksNesting, nestedParts, sunburstBlockedReason } from './nested-totals'
import { barsOf, datesToOpen, hasPeople, noBreakdownYet, whoIsWho } from './new-and-lost'
import { ignoresProperty, oncePerOf } from './once-per'
import { eachText, onceText } from './over-time-words'
import type { PathEdits } from './path-content'
import { compareWithPrior } from './period-change'
import { datesBlockedReason, rowsBlockedReason } from './retention-days'
import {
  asksForValues,
  formDays,
  isOpenEnded,
  missingInSpend,
  retentionFields,
  useRetentionOptions,
} from './retention-options'
import { hasValues, isOlderAnswer, onlyCurrency, optionsHint, totalsMissing, totalsRowNames } from './retention-totals'
import { FiltersLookAtA, RetentionTotalsHint, RowsHint } from './retention-totals-hint'
import { savedEventReason } from './saved-event-reason'
import { formType, sessionFormat, sessionQuery } from './sessions'
import { SessionsHint } from './sessions-hint'
import { ShareLink } from './share-link'
import { SpendRow } from './spend-row'
import { buildTopKQuery, DEFAULT_TOP_K, topKIncompleteReason } from './top-k'
import { TopKControls } from './top-k-controls'
import { seriesTrends, wholeBuckets } from './trend'
import { useOverTime } from './use-over-time'
import { usePriorPeriod } from './use-prior-period'
import {
  buildSankeyData,
  buildUserFlowQuery,
  flowEventKinds,
  flowFilterKinds,
  hasStepsOf,
  isUserFlowConfigValid,
  pathTitle,
  sankeyIncompleteReason,
  userFlowIncompleteReason,
} from './user-flow'
import { UserFlowControls } from './user-flow-controls'
import { linesAtZero, rangesByStart, showsUsualRange, useChartUsual, usualRangeNeeds } from './usual-range'
import { tileValueFormat } from './value-format'
import { notWithWeekdayHour, weekdayHourBlockedReason, weekdayHourRangeReason } from './weekday-hour-view'

// The hours of a week are a view of Trends here, so an address that asks for them opens as one.
const getInitialInsightType = (initialInsightType: InsightType | undefined) => {
  if (initialInsightType !== undefined && INSIGHT_TYPE_VALUES.includes(initialInsightType)) {
    return initialInsightType
  }
  return InsightType.TRENDS
}

const getInitialGranularity = (initialGranularity: Granularity | undefined) => {
  if (initialGranularity !== undefined && GRANULARITY_VALUES.includes(initialGranularity)) {
    return initialGranularity
  }
  return Granularity.DAY
}

const Insights = () => {
  // Project and RPC context.
  const project = useAtomValue(activeProjectAtom)
  const can = useCan()
  const reportingTimeZone = useAtomValue(activeProjectTimezoneAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  const fetchSchema = useSetAtom(fetchFilterSchemaAtom)
  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)
  const initialFilterState = useMemo(
    () => readFilterQueryParams(undefined, { defaultInsightType: InsightType.TRENDS }),
    [],
  )
  const [kept, keep] = useKeptPage<{
    timeRange: TimeRange | undefined
    look: Look
    formatOf: readonly string[]
    hasSkippers: boolean
  }>()

  useEffect(() => {
    if (initialFilterState.parseWarning) {
      toast.warning(initialFilterState.parseWarning, { id: 'filter-parse-warning' })
    }
  }, [])

  // Local query state.
  const [insightType, setInsightType] = useState(() => getInitialInsightType(initialFilterState.insightType))
  const isTrends = insightType === InsightType.TRENDS
  const eventFilters = useEventFilters(initialFilterState.eventFilters)
  const formulas = useFormulas(initialFilterState.formulas, eventFilters.filtersAtom, isTrends)
  const retention = useRetentionOptions(initialFilterState.retention)
  const { options: retentionOptions, update: updateRetention } = retention
  const [timeRange, setTimeRange] = useState<TimeRange | undefined>(() =>
    kept ? refreshTimeRange(kept.timeRange) : (initialFilterState.timeRange ?? DEFAULT_INSIGHTS_RANGE()),
  )
  // The dates that start where they say, even within a bar. A link can bring some.
  const [exactRange, setExactRange] = useState(() => (initialFilterState.exactStart ? timeRange : undefined))
  // Clamped, since This month can outgrow hours while the page is left.
  const [pickedGranularity, setGranularity] = useState(() =>
    clampGranularity(getInitialGranularity(initialFilterState.granularity), timeRange),
  )
  const [look, setLook] = useState(() => kept?.look ?? initialFilterState.look)
  const changeLook = useCallback((next: Partial<Look>) => setLook(last => ({ ...last, ...next })), [])
  const { view: pickedView, funnelView, timingPlot, timelineOpen } = look
  const pickTimingPlot = useCallback((plot: TimingPlot) => changeLook({ timingPlot: plot }), [changeLook])
  const [comparePrior, setComparePrior] = useState(initialFilterState.comparePrior)
  // As it was picked. A second event, bars or an average only put it aside.
  const [usualRange, setUsualRange] = useState(initialFilterState.includeUsualRange)
  // readFilterQueryParams always resolves this, falling back to the default itself.
  const [userFlowConfig, setUserFlowConfig] = useState(() => initialFilterState.userFlowConfig)
  // Only a funnel's link brings this, and it lasts as long as the two events.
  const [broughtSkippers] = useState(() => kept?.hasSkippers ?? openedWithSkippers())
  useEffect(forgetSkippers, [])
  const openedFlow = initialFilterState.userFlowConfig
  const hasSkippers =
    broughtSkippers &&
    userFlowConfig.form === openedFlow.form &&
    userFlowConfig.from === openedFlow.from &&
    userFlowConfig.to === openedFlow.to
  const [funnelOptions, setFunnelOptions] = useState(() => ({
    conversionWindow: initialFilterState.conversionWindow,
    includeStepTiming: initialFilterState.includeStepTiming,
    sameProperties: initialFilterState.sameProperties,
    includePoints: initialFilterState.includePoints,
  }))
  const { propFilters, addFilter, updateFilter, removeFilter } = useFilterState(initialFilterState.propFilters)
  const [breakdowns, setBreakdowns] = useState(() => initialFilterState.breakdowns)
  // Only a link brings these two. One lasts as long as its splits, the other until somebody picks dates or other bars.
  const breakdownLimit =
    breakdowns === initialFilterState.breakdowns ? initialFilterState.breakdownLimit : BREAKDOWN_RESPONSE_LIMIT
  const exactStart =
    !!timeRange &&
    timeRange === exactRange &&
    pickedGranularity === getInitialGranularity(initialFilterState.granularity)
  const [topK, setTopK] = useState(() => initialFilterState.topK ?? DEFAULT_TOP_K)
  const [map, setMap] = useState(() => initialFilterState.map ?? DEFAULT_MAP)
  const [includeCookieless, setIncludeCookieless] = useState(() => initialFilterState.includeCookieless)
  // Not includeBotsAtom: showing bots on Events must not change the numbers here.
  const [includeBots, setIncludeBots] = useState(() => readIncludeBotsParam())

  const isUserFlow = insightType === InsightType.USER_FLOW
  const isRetention = insightType === InsightType.RETENTION
  const isSessions = insightType === InsightType.SESSION_STATS
  const retentionMeasure = rowsMeasure(insightType, eventFilters.entries)
  const addsUp = !!retentionMeasure
  const ofSpend = retentionMeasure === RetentionMeasure.RETURN_ON_SPEND
  const filtersLookAtFirst = asksForValues(insightType, eventFilters.entries, retentionOptions)
  const retentionDays = formDays(eventFilters.entries, retentionOptions)
  const sentEntries = useMemo(() => askedRows(insightType, eventFilters.entries), [insightType, eventFilters.entries])
  const weekdayHourBlocked = weekdayHourBlockedReason({
    events: sentEntries,
    breakdowns,
    formulas: formulas.formulas,
  })
  const sunburstBlocked = sunburstBlockedReason({
    events: sentEntries,
    session: isSessions ? sessionQuery(sentEntries[0]).session : undefined,
    breakdowns,
    // A trend's stay in the form, unseen, while it asks about sessions.
    formulas: isTrends ? formulas.formulas : [],
  })
  // Either is drawn as a line for as long as something that it doesn't go with is there.
  const isWeekdayHour = isTrends && pickedView === 'weekday-hour' && !weekdayHourBlocked
  const isSunburst = (isTrends || isSessions) && pickedView === 'sunburst' && !sunburstBlocked
  const fallsBack =
    (pickedView === 'weekday-hour' && !isWeekdayHour) ||
    (pickedView === 'sunburst' && !isSunburst) ||
    (pickedView === 'treemap' && !isTrends && !isSessions)
  const viewMode = fallsBack ? 'line' : pickedView
  // The others show the period's own numbers, whatever was picked for a line.
  const takesAnalysis = !viewShowsRangeValues(viewMode)
  // What the server is asked for, and what the address and a tile keep.
  const askedType = isWeekdayHour ? InsightType.WEEKDAY_HOUR : insightType
  const isHowOften = insightType === InsightType.HOW_OFTEN
  const isNewAndLost = insightType === InsightType.NEW_AND_LOST
  const hasNoBuckets = hasNoBars(askedType)
  const granularity = barsOver({ insightType: askedType, ...retentionDays }, pickedGranularity, timeRange)

  // The events of the chart: a user flow names its own, and every other type has them in its rows.
  const chartEventKinds = () => {
    if (!isUserFlow) return eventFilters.entries.map(e => e.kind)
    return flowEventKinds(userFlowConfig)
  }
  // Those whose properties the chart's filters read.
  const filteredKinds = () => {
    if (isUserFlow) return flowFilterKinds(userFlowConfig)
    return filtersLookAtFirst ? chartEventKinds().slice(0, 1) : chartEventKinds()
  }

  // Keep range and granularity backend-valid: cap a range too wide for any granularity to the
  // supported max, then bump a too-fine granularity (e.g. Hour over 30 days) to the finest that
  // still fits. Both combinations would otherwise be rejected by the backend.
  const handleTimeRangeChange = useCallback((range: TimeRange | undefined) => {
    const clamped = clampRange(range)
    setTimeRange(clamped)
    setGranularity(g => clampGranularity(g, clamped))
  }, [])

  // Schema loading and URL sync.
  const store = useStore()
  const { filtersAtom, reset: resetFilters } = eventFilters

  const fitEventRows = useCallback(
    (next: InsightType, previous?: InsightType) => {
      const entries = store.get(filtersAtom)
      const rows = rowsFor(next, entries, previous)
      if (rows === entries) return
      resetFilters(rows)
      const notice = entries.filter(entry => entry.kind).length > rows.length && eventCapNotice(next)
      if (notice) toast.warning(notice, { id: 'event-cap' })
    },
    [store, filtersAtom, resetFilters],
  )
  useLayoutEffect(() => fitEventRows(insightType), [fitEventRows, insightType])

  const changeInsightType = (next: InsightType) => {
    fitEventRows(next, insightType)
    setInsightType(next)
    if (next !== InsightType.NEW_AND_LOST) return
    const range = datesToOpen(timeRange)
    setTimeRange(range)
    setGranularity(size => clampGranularity(size === Granularity.MONTH ? size : Granularity.WEEK, range))
  }

  const {
    schema: globalSchema,
    anySchema,
    schemaOf,
    schemaError: globalSchemaError,
    kindSchemas,
    kindError,
  } = useGlobalFilterSchema({
    baseSchema: schema,
    baseSchemaError: schemaError,
    selectedEventKinds: filteredKinds(),
  })

  useEffect(() => {
    if (project) fetchSchema()
  }, [project, fetchSchema])
  const { events: savedEvents } = useSavedEvents()

  // Derived query config.
  const validEntries = eventFilters.validEntries
  const isFunnel = insightType === InsightType.FUNNEL
  const readsKinds = !kindSchemas && !kindError
  const { breakdownStep, pickBreakdownStep, onSplit } = useBreakdownStep({
    rows: validEntries,
    breakdowns,
    schemaOf,
    loading: readsKinds,
    opened: openedStep(initialFilterState, initialFilterState.eventFilters),
  })
  const splitBy = (next: string[]) => {
    onSplit(next)
    setBreakdowns(next)
  }
  const hasFunnelViews = isFunnel && validEntries.length > 1
  const showOverTime = hasFunnelViews && funnelOptions.includePoints
  const showFunnelTiming = hasFunnelViews && !showOverTime && funnelView === 'timing'
  const pickFunnelView = (view: typeof funnelView | 'over-time') => {
    setFunnelOptions(last => ({ ...last, includePoints: view === 'over-time' }))
    changeLook({ funnelView: view === 'timing' ? view : 'conversion' })
  }
  const wholeLimit = useMemo(() => (showOverTime ? wholePeriodLimit(timeRange) : undefined), [showOverTime, timeRange])
  const conversionWindow = funnelOptions.conversionWindow ?? wholeLimit
  // A trend of events or of sessions, which are the same chart.
  const drawsTrends = (isTrends && !isWeekdayHour) || isSessions
  const drawsOverDates = drawsTrends || showOverTime
  const isTopK = insightType === InsightType.TOP_K
  const isMap = insightType === InsightType.MAP
  const isTimeSeriesInsight = drawsOverDates || isRetention || isNewAndLost
  // The others have a dimension or a step of their own, or none to be split by.
  const takesBreakdowns = !isTopK && !isMap && !isUserFlow && !isHowOften && !isNewAndLost
  const userFlowReady = isUserFlowConfigValid(userFlowConfig)
  const bar = useStickyBar()
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
  const stickyClassName = isRetention || !bar.sticks ? 'relative z-auto' : 'sticky top-0 z-10'
  const maxEvents = eventEntryCap(askedType)
  const cookielessMatters = cookielessAffectsQuery({ insightType, entries: sentEntries, topK, map })
  const cookielessPersonBased = isPersonBasedInsight(insightType, topK)
  const cookielessBlocked = cookielessBlockedReason(insightType)
  const countsCookieless = includeCookieless && !cookielessBlocked

  const hasIncompleteNumericAggregation = useMemo(
    () =>
      sentEntries.some(entry => {
        const { aggregation, aggregationProperty } = rowMeasure(insightType, entry)
        return isIncompleteNumericAggregation(aggregation, aggregationProperty)
      }),
    [insightType, sentEntries],
  )

  const topKIncomplete = isTopK ? topKIncompleteReason(topK) : null
  const mapIncomplete = isMap ? mapIncompleteReason(map) : null
  const userFlowIncomplete = isUserFlow ? userFlowIncompleteReason(userFlowConfig) : null

  // Each insight type is "configured enough to run" for a different reason: user flow, top-k and
  // map carry no event rows at all, so the row count can't gate them.
  const queryConfigured = () => {
    if (isUserFlow) return userFlowReady
    if (isTopK) return !topKIncomplete
    if (isMap) return !mapIncomplete
    if (addsUp) return !retentionLacks
    return sentEntries.length > 0 && !hasIncompleteNumericAggregation
  }

  // Built at render, not in the query fn, so the bots chip reads the spec that is actually sent.
  const { spec, botsForced } = useMemo(() => {
    const globalFilters = toProtoFilters(propFilters)
    const filterGroups = globalFilters.length > 0 ? [{ filters: globalFilters, operator: LogicalOperator.AND }] : []
    // Top-k and map specs carry no events/breakdowns (the backend rejects them); the scope
    // event rides inside topK / map instead.
    let base
    if (isTopK) {
      base = {
        insightType,
        filterGroups,
        filterGroupsOperator: LogicalOperator.AND,
        topK: buildTopKQuery(topK, validEntries[0]),
        includeCookieless,
      }
    } else if (isMap) {
      base = {
        insightType,
        filterGroups,
        filterGroupsOperator: LogicalOperator.AND,
        map: buildMapQuery(map, validEntries[0]),
        includeCookieless,
      }
    } else if (isSessions) {
      base = {
        ...sessionQuery(sentEntries[0]),
        filterGroups,
        filterGroupsOperator: LogicalOperator.AND,
        breakdowns: breakdowns.map(property => ({ property })),
        breakdownLimit: breakdowns.length === 0 ? 0 : breakdownLimit,
        nestBreakdowns: isSunburst,
      }
    } else {
      base = {
        insightType: askedType,
        events: isUserFlow
          ? []
          : sentEntries.map(entry => ({
              event: {
                kind: entry.kind,
                filters: toProtoFilters(entry.filters),
              },
              ...rowMeasure(askedType, entry),
            })),
        userFlow: isUserFlow ? buildUserFlowQuery(userFlowConfig) : undefined,
        ...(isFunnel
          ? {
              ...funnelOptions,
              conversionWindow,
              includePoints: showOverTime,
              // The line has no times between the steps.
              includeStepTiming: !showOverTime && (showFunnelTiming || funnelOptions.includeStepTiming),
              breakdownStep,
            }
          : undefined),
        filterGroups,
        filterGroupsOperator: LogicalOperator.AND,
        breakdowns: takesBreakdowns ? breakdowns.map(property => ({ property })) : [],
        breakdownLimit: takesBreakdowns && breakdowns.length > 0 ? breakdownLimit : 0,
        nestBreakdowns: isSunburst,
        ...retentionFields(insightType, sentEntries, retentionOptions, breakdowns),
        includeCookieless: countsCookieless,
      }
    }
    const forced = specReadsBotOnlyData(base, savedEvents)
    return { spec: { ...base, includeBots: includeBots || forced }, botsForced: forced }
  }, [
    propFilters,
    isTopK,
    isMap,
    isSessions,
    isUserFlow,
    isFunnel,
    isSunburst,
    showFunnelTiming,
    showOverTime,
    conversionWindow,
    takesBreakdowns,
    insightType,
    askedType,
    topK,
    map,
    validEntries,
    sentEntries,
    retentionOptions,
    userFlowConfig,
    funnelOptions,
    breakdowns,
    breakdownStep,
    breakdownLimit,
    includeCookieless,
    countsCookieless,
    includeBots,
    savedEvents,
  ])

  const drawnBy = useMemo(
    () => ({ formulas: isTrends ? writtenFormulas(formulas.formulas) : [], events: sentEntries }),
    [isTrends, formulas.formulas, sentEntries],
  )
  // The page draws formulas over the answer. Only the usual range of a formula's line is worked out by the server, which
  // then needs the formula, and what it hides.
  const usualOf = usualRange && drawsTrends ? drawnBy : undefined
  const askedSpec = useMemo(() => {
    const asked = create(InsightQuerySpecSchema, spec)
    if (!usualOf) return asked
    const own = withFormulas(asked, usualOf)
    own.includeUsualRange = !usualRangeNeeds(own)
    return sentSpec(own)
  }, [spec, usualOf])
  // Only a link brings how the numbers are printed, as dollars or as "orders", and the page has no control for it. So it
  // is there for as long as the chart is about the same numbers, and comes back with them.
  const formSpec = useMemo(() => withFormulas(askedSpec, drawnBy), [askedSpec, drawnBy])
  const [formatOf] = useState(() => kept?.formatOf ?? measuresOf(formSpec))
  const { includePoints } = funnelOptions
  // What the address, a tile and a link to the chart have of it. The rest waits for the chart that it was picked on.
  const ownLook = useMemo(
    () =>
      lookOf({ insightType: askedType, includePoints }, isMeasuredAs(formSpec, formatOf) ? look : withoutFormat(look)),
    [askedType, includePoints, formSpec, formatOf, look],
  )
  useEffect(() => {
    writeFilterQueryParams(sentEntries, propFilters, {
      insightType: askedType,
      formulas: isTrends ? formulas.formulas : undefined,
      granularity,
      timeRange,
      exactStart,
      comparePrior: drawsOverDates && comparePrior,
      breakdowns,
      breakdownStep,
      breakdownLimit,
      nestBreakdowns: isSunburst,
      includeUsualRange: drawsTrends && usualRange,
      look: ownLook,
      userFlowConfig: isUserFlow ? userFlowConfig : undefined,
      ...funnelOptions,
      topK: isTopK ? topK : undefined,
      map: isMap ? map : undefined,
      retention: retentionOptions,
      includeCookieless: cookielessMatters ? includeCookieless : undefined,
    })
    writeIncludeBotsParam(includeBots)
  }, [
    sentEntries,
    formulas.formulas,
    isTrends,
    drawsOverDates,
    propFilters,
    askedType,
    granularity,
    timeRange,
    exactStart,
    comparePrior,
    usualRange,
    ownLook,
    breakdowns,
    breakdownStep,
    breakdownLimit,
    isSunburst,
    isUserFlow,
    userFlowConfig,
    funnelOptions,
    isTopK,
    topK,
    isMap,
    map,
    retentionOptions,
    includeCookieless,
    cookielessMatters,
    includeBots,
  ])
  useEffect(() => keep({ timeRange, look, formatOf, hasSkippers }))

  const retentionLacks = totalsMissing(askedSpec)
  // A chart over a limit the server refuses on is not sent: the chart area says which. A link can hold more filters
  // than the controls add.
  const overLimit = useMemo(() => {
    const sentence = limitViolation(InsightQuerySpecSchema, askedSpec)
    return sentence ? `${sentence}.` : null
  }, [askedSpec])
  const ofSaved = savedEventReason(askedSpec, savedEvents)
  // With a deleted event in it there is no way to split it either.
  const byLastStep = !ofSaved && splitsByLastStep(askedSpec)
  // Another step can turn out to have the property, which the funnel then goes by.
  const findsStep = byLastStep && readsKinds
  const limitReason =
    ofSaved?.reason ??
    overLimit ??
    (isRetention ? datesBlockedReason(retentionDays, granularity) : null) ??
    weekdayHourRangeReason(askedType, timeRange)

  const queryKey = stringifyQueryKey({
    project: project?.id,
    // Without hidden: hiding an event redraws the answer rather than asking again.
    entries: eventFilters.entries.map(({ hidden: _, ...entry }) => entry),
    timeRange,
    insightType: askedType,
    granularity,
    propFilters,
    breakdowns,
    breakdownStep: askedSpec.breakdownStep,
    breakdownLimit,
    nested: isSunburst || undefined,
    usualOf: askedSpec.includeUsualRange ? askedSpec.formulas.map(({ expression }) => expression) : undefined,
    userFlowConfig: isUserFlow ? userFlowConfig : undefined,
    conversionWindow: askedSpec.conversionWindow?.seconds.toString(),
    includeStepTiming: isFunnel ? askedSpec.includeStepTiming : undefined,
    overTime: showOverTime || undefined,
    sameProperties: askedSpec.sameProperties,
    topK: isTopK ? topK : undefined,
    map: isMap ? map : undefined,
    retention: isRetention ? retentionOptions : undefined,
    includeCookieless,
    includeBots: spec.includeBots,
    // The query's floored `from` depends on the project zone, so a zone change must refetch.
    reportingTimeZone,
  })

  const asks = !!project && !!timeRange && !limitReason && queryConfigured()
  const request = useMemo(
    () =>
      create(QueryRequestSchema, {
        granularity,
        timeRange: toProtoTimeRange(
          timeRange
            ? {
                from: exactStart ? timeRange.from : firstBar(askedType, timeRange, granularity, reportingTimeZone),
                to: timeRange.to,
              }
            : undefined,
        ),
        spec: askedSpec,
      }),
    [askedSpec, askedType, granularity, timeRange, exactStart, reportingTimeZone],
  )

  // Remote query execution.
  const {
    data: queried,
    dataKey: resultKey,
    loading,
    error,
    retry,
  } = useDebouncedQuery(
    queryKey,
    async signal => {
      const askedAt = new Date()
      const resp = await insightsRPC.query(request, { headers, signal })
      // One event per settled query: useDebouncedQuery re-runs this fn only when queryKey changes,
      // and the 300ms debounce collapses keystrokes, so no dedup is needed here. Shape only, never
      // filter values: insightType/counts answer "what kinds of insights get run, how complex"
      // without carrying a customer's property values (which is why $url drops the query string).
      // Counts describe what was *sent*, not what the editor happens to be holding. User flow sends
      // neither events nor breakdowns, and top-k/map send no breakdowns (the backend rejects them),
      // so reporting the rows left over from a previous insight type biased the shape by whatever
      // preceded it. nodeKind is the
      // dimension that actually distinguishes one user-flow query from another, and it is a
      // category rather than a value.
      trackEvent('insight_queried', {
        insightType: InsightType[askedType]?.toLowerCase() ?? 'unknown',
        eventCount: isUserFlow ? 0 : isTopK || isMap ? 1 : sentEntries.length,
        breakdownCount: takesBreakdowns ? breakdowns.length : 0,
        hasGlobalFilters: spec.filterGroups.length > 0,
        includeCookieless: countsCookieless,
        includeBots: spec.includeBots,
        ...(isUserFlow
          ? {
              nodeKind: UserFlowQuery_NodeKind[userFlowConfig.nodeKind]?.toLowerCase() ?? 'unknown',
              pathForm: userFlowConfig.form,
            }
          : {}),
        ...((isTrends || isHowOften) && askedSpec.events.length > 0
          ? { measures: measureKinds(askedSpec.events) }
          : {}),
        ...(askedSpec.retentionMeasure
          ? { retentionMeasure: RetentionMeasure[askedSpec.retentionMeasure].toLowerCase() }
          : {}),
        ...(askedSpec.session ? { sessionMetric: SessionMetric[askedSpec.session.metric].toLowerCase() } : {}),
        ...(askedSpec.includePoints ? { overTime: true } : {}),
      })
      return resultFor(request, resp, timeRange && { range: timeRange, at: askedAt })
    },
    { enabled: asks },
  )

  // Result normalization.
  const result = queried?.result ?? EMPTY_RESULT
  const nameOf = useEventNamer(queried?.eventNames)
  const resultGranularity = queried?.granularity ?? granularity
  const unknownResultCase = isUnknownCase(result.case)
  useEffect(() => {
    if (unknownResultCase) console.warn('Unrecognized insight result case:', result.case)
  }, [unknownResultCase, result.case])

  // A result stays up while the next query runs, so its series are read against the spec that asked for them.
  const resultSpec = queried?.spec
  // Unless it is another type's, which draws nothing here: "No data yet" would read as this one's answer. So does a
  // line's in a sunburst or a funnel, and the other way round. Or it has no times between steps, like one about a single
  // event.
  const answersOther =
    formType(resultSpec) !== askedType ||
    resultSpec?.nestBreakdowns !== isSunburst ||
    resultSpec.includePoints !== showOverTime ||
    (showFunnelTiming && !(resultSpec?.includeStepTiming && resultSpec.events.length > 1))
  const pending = asks && !error && answersOther
  const resultKinds = useMemo(() => (resultSpec?.events ?? []).map(entry => entry.event?.kind ?? ''), [resultSpec])
  const resultBreakdowns = useMemo(() => (resultSpec?.breakdowns ?? []).map(({ property }) => property), [resultSpec])
  const trendSeries = useMemo(() => {
    if (result.case !== 'trends') return EMPTY_ARRAY
    return sortTrendSeries(result.value.series, resultKinds)
  }, [result, resultKinds])

  const funnelResult = result.case === 'funnel' ? result.value : undefined
  const overTime = useOverTime(queried, reportingTimeZone, nameOf)
  const limit = overTime?.limit
  // The one that goes without a pick, once the server has said which.
  const autoLimit = durationSeconds(wholeLimit ?? (resultSpec?.conversionWindow ? undefined : limit))
  const everyoneGets = durationSeconds(funnelOptions.conversionWindow) ?? autoLimit
  // One with values by position has none where nobody did its first event, nor has a split funnel. A funnel by a
  // property has none where no event has it.
  const canLackSeries =
    hasValues(resultSpec) || !!oncePerOf(funnelResult) || (!!funnelResult && resultBreakdowns.length > 0)
  const emptySeriesResult =
    (result.case === 'retention' || result.case === 'funnel') && result.value.series.length === 0 && !canLackSeries

  useEffect(() => {
    if (emptySeriesResult) console.warn('Empty series in result: expected at least one')
  }, [emptySeriesResult])

  const draw = useTrendsDraw(resultSpec, drawnBy, nameOf, resultKey === queryKey)
  const noteChart = useMemo(() => drawnSpec(resultSpec, draw), [resultSpec, draw])
  // The page asks for the raw events. A saved query also keeps the formulas and which rows they hide.
  const tileSpec = queryConfigured()
    ? {
        ...buildInsightSpec({
          insightType: askedType,
          entries: eventFilters.entries,
          formulas: formulas.formulas,
          propFilters,
          breakdowns,
          userFlowConfig,
          topK,
          map,
          retention: retentionOptions,
          includeCookieless,
          includeBots,
          saved: savedEvents,
          includeUsualRange: usualRange,
          breakdownLimit,
          breakdownStep,
          ...funnelOptions,
          savedGroups: undefined,
        }),
        nestBreakdowns: isSunburst,
      }
    : undefined
  let compareBlocked: string | null = t`Needs a line or area chart`
  if (isDashboardView(viewMode)) {
    const tileViewMode = tileViewModeFor(insightType, viewMode)
    compareBlocked = compareBlockedReason(tileViewMode, resultKey === queryKey ? noteChart : tileSpec)
  }
  if (isNewAndLost) compareBlocked = t`New and lost has no earlier period beside it yet`
  const comparing = drawsOverDates && comparePrior && !compareBlocked
  const asksPrior = comparing && asks && resultKey === queryKey && (drawsTrends || !!limit)
  // The earlier dates can be fewer, for which the server would pick a shorter limit.
  const priorRequest = useMemo(
    () => (limit ? { ...request, spec: { ...askedSpec, conversionWindow: limit } } : request),
    [limit, request, askedSpec],
  )
  const prior = usePriorPeriod(
    asksPrior ? priorRequest : undefined,
    queried?.coveredRange,
    timeRange,
    reportingTimeZone,
  )
  const overTimeBefore = useOverTime(prior.funnel, reportingTimeZone, nameOf)

  const analysis = useMemo(() => tileAnalysis(look.options, resultSpec), [look.options, resultSpec])
  // Apart from the rest of the analysis, so a goal being typed doesn't work the series out again.
  const { rolling, runningTotal } = analysis
  const usualShown = showsUsualRange({
    answered: resultSpec,
    wanted: askedSpec,
    view: viewMode,
    rolling,
    runningTotal,
  })
  // A count with no rows still means zero. If it usually isn't, or the prior window had data, draw that fall on the
  // current window's axis.
  const priorSeries = prior.trends?.series
  const fillRange = queried?.fillRange
  const chartSeries = useMemo(() => {
    if (trendSeries.length > 0 || result.case !== 'trends') return trendSeries
    const usualHere = usualShown ? rangesByStart(result.value.usualRange?.points ?? EMPTY_ARRAY) : undefined
    const usualLines = linesAtZero(usualHere, resultSpec)
    if (usualLines.length > 0 || !priorSeries || !fillRange) return usualLines
    const time = timestampFromDate(fillRange.from)
    return priorSeries.map(({ eventKind, eventIndex, breakdown }) =>
      create(TrendSeriesSchema, { eventKind, eventIndex, breakdown, points: [{ time, value: 0 }], total: 0 }),
    )
  }, [trendSeries, result, resultSpec, usualShown, priorSeries, fillRange])
  let resultSeriesCount = 0
  if (result.case === 'trends') resultSeriesCount = chartSeries.length
  if (result.case === 'funnel' || result.case === 'retention') resultSeriesCount = result.value.series.length
  const nestedTotals = result.case === 'trends' ? result.value.nestedTotals : EMPTY_ARRAY

  // The events that haven't come in. Once one has, the chart is asked for again, over a period that ends now: the one on
  // screen ended before the event did. One that only the period before has is in, as is one with a usual range.
  const drawn = useMemo(() => drawnEvents(resultSpec, result), [resultSpec, result])
  const before = useMemo(
    () => [...usualEvents(resultSpec, result), ...(prior.drawn ?? [])],
    [resultSpec, result, prior.drawn],
  )
  const askedKinds = ofSpend ? [...chartEventKinds(), retentionOptions.spend.kind] : chartEventKinds()
  // Those of the answer too: it stays up while the form asks for others.
  const notIn = useUnseen([...askedKinds, ...resultKinds], {
    drawn,
    before,
    answer: queried,
    onArrival: () => {
      retry()
      handleTimeRangeChange(refreshTimeRange(timeRange, { exactEnd: true }))
    },
  })
  const unseen = useStable(notIn.filter(kind => askedKinds.includes(kind)))
  const alike = eventMeantBy(unseen, schema?.events)
  // Its filters and its property stay, as they were meant for the event with this name.
  const takeAlike = () => {
    if (!alike) return
    const [slip] = unseen
    const rename = <T extends { kind: string }>(event: T) => (event.kind === slip ? { ...event, kind: alike } : event)
    resetFilters(store.get(filtersAtom).map(rename))
    setUserFlowConfig(config => ({
      ...config,
      from: rename(config.from),
      to: rename(config.to),
      scope: rename(config.scope),
    }))
    updateRetention({ spend: rename(retentionOptions.spend) })
  }

  const drawRows = useCallback(
    (rows: TrendsDraw) =>
      drawTrends(
        chartSeries,
        rows,
        resultGranularity,
        reportingTimeZone,
        queried?.fillRange,
        takesAnalysis ? { rolling, runningTotal } : undefined,
        queried?.coveredRange,
      ),
    [chartSeries, resultGranularity, reportingTimeZone, queried, rolling, runningTotal, takesAnalysis],
  )
  const drawing = useMemo(() => drawRows(withoutUnseen(draw, notIn)), [drawRows, draw, notIn, themeRevision])
  const trends = useMemo(
    () =>
      analysis.trendLine && VIEW_ANALYSIS[viewMode].trendLine
        ? seriesTrends(drawing.tablePoints, resultGranularity, reportingTimeZone, queried?.coveredRange)
        : undefined,
    [analysis.trendLine, viewMode, drawing, resultGranularity, reportingTimeZone, queried],
  )
  const usual = useChartUsual({
    isShown: usualShown,
    result,
    points: drawing.tablePoints,
    granularity: resultGranularity,
    timeZone: reportingTimeZone,
    range: queried?.coveredRange,
  })
  const priorTrends = prior.trends
  const comparison = useMemo(
    () =>
      priorTrends &&
      compareWithPrior(priorTrends, {
        series: chartSeries,
        coveredRange: queried?.coveredRange,
        granularity: resultGranularity,
        timeZone: reportingTimeZone,
        draw,
        bucketCount: drawing.chartData.length,
        colors: drawing.colors,
        analysis: { rolling, runningTotal },
      }),
    [priorTrends, chartSeries, queried, resultGranularity, reportingTimeZone, draw, drawing, rolling, runningTotal],
  )

  // Chart and table data shaping.
  const retentionSeriesList = useMemo(() => {
    if (result.case !== 'retention') return EMPTY_ARRAY
    return result.value.series
  }, [result])

  const retentionCohorts = useMemo(() => retentionSeriesList[0]?.cohorts ?? EMPTY_ARRAY, [retentionSeriesList])

  const topKRows = useMemo(() => {
    if (result.case !== 'topK') return EMPTY_ARRAY
    return result.value.rows
  }, [result])

  const funnelSeriesData = useMemo(
    () => toFunnelSeriesData(funnelResult, resultKinds, nameOf),
    [funnelResult, resultKinds, nameOf, themeRevision],
  )

  const retentionLabels = useMemo(
    () => disambiguateLabels(retentionSeriesList.map((s, si) => breakdownLabel(s.breakdown, seriesName(si + 1)))),
    [retentionSeriesList],
  )

  const seriesAggregations = result.case === 'trends' ? drawing.aggregations : EMPTY_ARRAY
  const eventFilterColors = useMemo(
    () => eventRowColors(eventFilters.entries, sentEntries, insightType),
    [eventFilters.entries, sentEntries, insightType, themeRevision],
  )
  const userFlow = useMemo(
    () => (result.case === 'userFlow' ? buildSankeyData(result.value, resultSpec?.userFlow) : undefined),
    [result, resultSpec],
  )
  const { didNotArrive, leaveOut } = userFlowConfig
  const drawnFlow = resultSpec?.userFlow
  const canLeaveOut = hasStepsOf(userFlowConfig, drawnFlow) && leaveOut.length < (QUERY_LIMITS.flowLeftOut ?? 0)
  const pathEdits = useMemo<PathEdits>(() => {
    // The chart still has a step that was just left out, until the next answer. A menu that was open before the form
    // changed can name a step of other steps.
    const without = (name: string) =>
      setUserFlowConfig(config => {
        if (!hasStepsOf(config, drawnFlow)) return config
        return { ...config, leaveOut: [...new Set([...config.leaveOut, name])] }
      })
    return {
      didNotArrive,
      onSideChange: next => setUserFlowConfig(config => ({ ...config, didNotArrive: next })),
      onLeaveOut: canLeaveOut ? without : undefined,
    }
  }, [didNotArrive, canLeaveOut, drawnFlow])

  const showCurrency = useCallback(
    (code: string) => {
      const [first, second] = store.get(filtersAtom)
      resetFilters([first, onlyCurrency(second, code)])
      if (ofSpend) updateRetention({ spend: onlyCurrency(retentionOptions.spend, code) })
    },
    [store, filtersAtom, resetFilters, ofSpend, retentionOptions, updateRetention],
  )

  const { properties: spendHas } = useSentProperties(ofSpend ? retentionOptions.spend.kind : '')
  // From the form, since the answer on screen can be older: a second press then adds nothing.
  const filterSpend = useCallback(() => {
    const { spend } = retentionOptions
    updateRetention({
      spend: { ...spend, filters: [...spend.filters, ...missingInSpend(askedSpec, spendHas).filters] },
    })
  }, [retentionOptions, askedSpec, spendHas, updateRetention])

  // Render helpers.
  const getEventColorDot = useCallback((eventName: string) => getSeriesColor(eventName).dot, [themeRevision])

  const overTimeHelp = useMemo(
    () => ({
      onLimit: (seconds: number) =>
        setFunnelOptions(last => ({ ...last, conversionWindow: conversionWindowFromSeconds(BigInt(seconds)) })),
      onRange: handleTimeRangeChange,
    }),
    [handleTimeRangeChange],
  )
  // With the limit that the line went by. Without one the funnel would count only what happened on that day. Where the
  // first bucket starts within a day, so does its funnel, or it would have people whom the point hasn't.
  const showBucketFunnel = useCallback(
    (range: TimeRange) => {
      handleTimeRangeChange(range)
      if (exactStart) setExactRange(range)
      setFunnelOptions(last => ({ ...last, conversionWindow: limit, includePoints: false }))
    },
    [handleTimeRangeChange, exactStart, limit],
  )

  // The answer on screen can still be about the numbers before.
  const valueFormat = useMemo(() => {
    const own = noteChart && isMeasuredAs(noteChart, formatOf) ? formatOnly(look.options) : undefined
    return sessionFormat(noteChart, tileValueFormat(own))
  }, [noteChart, formatOf, look.options])
  // For a tile and a link of its own.
  const chartOptions = drawsOverDates
    ? (ownLook.options ?? create(VisualizationOptionsSchema))
    : formatOnly(ownLook.options)

  const chartRef = useRef<HTMLDivElement>(null)
  const timelineId = useId()
  const hasNotes = isNewAndLost || showOverTime || (drawsTrends && viewDrawsNotes(viewMode))
  const toggleTimeline = () => {
    if (!timelineOpen) trackFeature({ featureId: 'notes.timeline', featureName: 'Notes timeline' })
    changeLook({ timelineOpen: !timelineOpen })
  }
  let drawnCount = isSunburst ? nestedTotals.length : resultSeriesCount
  if (result.case === 'topK') drawnCount = topKRows.length
  if (result.case === 'funnel' && showFunnelTiming) drawnCount = funnelSeriesData.filter(drawsTimes).length
  if (overTime) drawnCount = overTime.lines.filter(hasRate).length
  if (result.case === 'userFlow') drawnCount = result.value.nodes.length
  if (result.case === 'howOften') drawnCount = result.value.ranges.length
  if (result.case === 'weekdayHour') drawnCount = result.value.hours.filter(({ value }) => value > 0).length
  if (result.case === 'newAndLost' && hasPeople(barsOf(result.value))) drawnCount = result.value.periods.length
  const isOlder =
    drawing.lacksTotals ||
    (result.case === 'trends' && lacksNesting(resultSpec, result.value)) ||
    (result.case === 'retention' && isOlderAnswer(result.value, resultSpec)) ||
    (result.case === 'funnel' &&
      (ignoresProperty(resultSpec, result.value) ||
        ignoresStep(resultSpec, result.value) ||
        (resultSpec?.includePoints === true && !overTime))) ||
    !!userFlow?.isOlderAnswer
  const drawnCase = isOlder ? undefined : result.case
  const canShare = canShareInsight({
    insightType: askedType,
    resultCase: drawnCase,
    drawnCount,
    loading,
    error,
    queryKey,
    resultKey,
  })
  // What is on screen, as a file. None where there is nothing to see, or not yet.
  const drawnCsv = () => {
    if (!resultSpec || resultKey !== queryKey || !asks || loading || error) return undefined
    const whole = isSunburst && nestedParts(nestedTotals, resultBreakdowns)
    if (whole) {
      return { name: 'pug-insights-sunburst.csv', write: () => nestedTotalsCsv(whole, resultBreakdowns) }
    }
    if (drawnCase === 'trends' && trendSeries.length > 0 && drawing.tableData.length > 0) {
      // With the zeros of an event that hasn't come in: the chart says so, which a file can't.
      const write = () => {
        const { tableData, names } = drawRows(draw)
        return trendsCsv(tableData, names, resultGranularity, reportingTimeZone)
      }
      return { name: isSessions ? 'pug-insights-sessions.csv' : 'pug-insights-trends.csv', write }
    }
    if (drawnCase === 'retention' && retentionSeriesList.some(({ cohorts }) => cohorts.length > 0)) {
      const write = () =>
        retentionCsv(retentionSeriesList, resultSpec, resultGranularity, reportingTimeZone, queried?.coveredRange)
      return { name: 'pug-insights-retention.csv', write }
    }
    if (result.case === 'howOften' && drawnCount > 0) {
      return { name: 'pug-insights-how-often.csv', write: () => howOftenCsv(result.value, resultSpec) }
    }
    if (result.case === 'weekdayHour' && drawnCount > 0) {
      return { name: 'pug-insights-weekday-hour.csv', write: () => weekdayHourCsv(result.value, resultSpec) }
    }
    if (result.case === 'newAndLost' && drawnCount > 0) {
      return { name: 'pug-insights-new-and-lost.csv', write: () => newAndLostCsv(result.value, reportingTimeZone) }
    }
    if (drawnCase === 'funnel' && overTime) {
      if (drawnCount === 0) return undefined
      const write = () => overTimeCsv(overTime, resultBreakdowns, resultGranularity, reportingTimeZone)
      return { name: 'pug-insights-funnel-over-time.csv', write }
    }
    if (drawnCase === 'funnel' && hasFunnelData(funnelSeriesData)) {
      return {
        name: 'pug-insights-funnel.csv',
        write: () => funnelCsv(funnelSeriesData, resultBreakdowns, funnelResult?.sameProperties[0]),
      }
    }
    // The chart says so where it lacks something, which a file can't.
    if (drawnCase === 'userFlow' && userFlow && userFlow.links.length > 0 && !sankeyIncompleteReason(userFlow)) {
      return { name: 'pug-insights-user-flow.csv', write: () => userFlowCsv(userFlow) }
    }
    const { topK, map } = resultSpec
    if (topK && topKRows.length > 0) {
      return { name: 'pug-insights-ranking.csv', write: () => topKCsv(topKRows, topK) }
    }
    const countries = countryCountsFromTopKRows(topKRows)
    if (map && countries.length > 0) {
      return { name: 'pug-insights-map.csv', write: () => mapCsv(countries, map) }
    }
    return undefined
  }
  const csv = drawnCsv()

  const hasFormulas = draw.formulas.length > 0
  const renderRowExtra = useMemo(() => {
    if (!drawsTrends && !isRetention && !hasNoBuckets) return undefined

    return (entry: EventFilterEntry, rowSchema: GetFilterSchemaResponse | null, rowSchemaError: string | null) => (
      <>
        <InsightsRowAggregationControls
          insightType={askedType}
          entry={entry}
          rowSchema={rowSchema}
          rowSchemaError={rowSchemaError}
          filtersAtom={eventFilters.filtersAtom}
          optionsAtom={retention.optionsAtom}
          setAggregation={eventFilters.setAggregation}
          setAggregationProperty={eventFilters.setAggregationProperty}
        />
        {hasFormulas && isTrends ? (
          <RowVisibilityToggle
            hidden={entry.hidden === true}
            onChange={hidden => eventFilters.setHidden(entry.id, hidden)}
          />
        ) : null}
      </>
    )
  }, [
    eventFilters.filtersAtom,
    eventFilters.setAggregation,
    eventFilters.setAggregationProperty,
    eventFilters.setHidden,
    retention.optionsAtom,
    hasFormulas,
    askedType,
    isTrends,
    drawsTrends,
    isRetention,
    hasNoBuckets,
  ])

  const typeTitle = shareCardTitle({
    insightType: askedType,
    eventKinds: chartEventKinds().map(nameOf),
    topK,
    sessionMetric: askedSpec.session?.metric,
    oncePer: askedSpec.sameProperties[0],
  })
  const questionTitle = (isUserFlow && pathTitle(userFlowConfig)) || typeTitle
  // Its link and its tile are of this view too, beside others of the same funnel.
  const chartTitle = showOverTime ? `${questionTitle} · ${t`Over time`}` : questionTitle
  const canLink = can('create', 'insight_share') && !!tileSpec && !!timeRange
  const shareLink = (title: string) =>
    tileSpec &&
    timeRange && (
      <ShareLink
        title={title}
        // Its dates keep their name, so a month that grows keeps its limit there too.
        spec={showOverTime ? { ...tileSpec, conversionWindow } : tileSpec}
        viewMode={viewMode}
        viewReason={
          showFunnelTiming ? t`A link can't show this view yet. Switch it back to Conversion first.` : undefined
        }
        visualization={chartOptions}
        granularity={granularity}
        range={timeRange}
      />
    )
  // How many a trend line can go by.
  const countBuckets = () => {
    if (overTime) return overTime.final
    if (drawing.tablePoints.length === 0) return undefined
    return wholeBuckets(drawing.tablePoints, resultGranularity, reportingTimeZone, queried?.coveredRange).length
  }
  const viewChip = (
    <OptionChip
      label={t`view`}
      icon={BarChart3}
      options={viewModes(isSessions)}
      value={viewMode}
      onChange={view => changeLook({ view })}
      isOptionDisabled={view => {
        if (view === 'sunburst') return sunburstBlocked
        if (view !== 'weekday-hour') return null
        return weekdayHourBlocked ?? weekdayHourRangeReason(InsightType.WEEKDAY_HOUR, timeRange)
      }}
    />
  )
  // It has none yet, and those of the chart before it are back with that one.
  const splits = isNewAndLost ? EMPTY_ARRAY : breakdowns
  const breakdownsOff = () => {
    if (isWeekdayHour) return notWithWeekdayHour()
    if (isNewAndLost) return noBreakdownYet()
    return breakdowns.length >= BREAKDOWN_MAX ? plural(BREAKDOWN_MAX, { other: 'Up to # breakdowns' }) : undefined
  }
  const noBreakdownReason = breakdownsOff()
  // Page render.
  if (!project) return <NoProject title={i18n._(SECTION_LABELS.insights)} icon={TrendingUp} />

  return (
    <Page
      title={i18n._(SECTION_LABELS.insights)}
      description={getPageDescription(askedType, userFlowConfig.form)}
      actionsWrap
      actions={
        <>
          {csv ? (
            <Button type="button" variant="outline" size="sm" onClick={() => downloadCsv(csv)}>
              <Download className="size-4" />
              <Trans>Download CSV</Trans>
            </Button>
          ) : null}
          {canShare && (canLink || !isMap) ? (
            <ShareChartButton
              // The map paints into a WebGL canvas, which a DOM snapshot copies as a blank rectangle.
              targetRef={isMap ? undefined : chartRef}
              defaultTitle={showFunnelTiming ? `${chartTitle} · ${t`Time to convert`}` : chartTitle}
              meta={timeRange ? fmtDateRange(timeRange) : ''}
              fallbackName="insight"
              link={canLink ? shareLink : undefined}
            />
          ) : null}
          {/* These two wrap together, or a phone would show the menu on a row of its own. */}
          <div className="flex items-center gap-2">
            {tileSpec && !isOlder ? (
              <AddToDashboardButton
                title={chartTitle}
                spec={tileSpec}
                limitReason={limitReason}
                viewReason={
                  showFunnelTiming
                    ? t`A dashboard can't show this view yet. Switch it back to Conversion first.`
                    : undefined
                }
                viewMode={viewMode}
                visualization={chartOptions}
                range={timeRange}
              />
            ) : null}
            {drawsTrends || hasNoBuckets || isTopK || isMap ? (
              <ChartMenu spec={noteChart} range={queried?.range} />
            ) : null}
          </div>
        </>
      }
    >
      <div
        ref={bar.watch}
        data-lost-on-reload={!isSameLook(look, ownLook) || undefined}
        className={cn(
          '-mx-page-gutter px-page-gutter space-y-2 border-b border-border/50 bg-background -mt-4 pt-1 pb-2 mb-4',
          stickyClassName,
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={timeRange} onChange={handleTimeRangeChange} />
          <OptionChip label={t`insight`} options={insightTypes()} value={insightType} onChange={changeInsightType} />
          {isTopK && (
            <TopKControls topK={topK} onChange={setTopK} schema={globalSchema} schemaError={globalSchemaError} />
          )}
          {isMap && <MapControls map={map} onChange={setMap} schema={globalSchema} schemaError={globalSchemaError} />}
          {hasFunnelViews && (
            <OptionChip
              label={t`view`}
              icon={BarChart3}
              options={[
                { label: t`Conversion`, value: 'conversion' },
                { label: t`Over time`, value: 'over-time' },
                { label: t`Time to convert`, value: 'timing' },
              ]}
              value={showOverTime ? 'over-time' : funnelView}
              onChange={pickFunnelView}
            />
          )}
          {isWeekdayHour && viewChip}
          {isTimeSeriesInsight && (
            <>
              <OptionChip
                label={t`granularity`}
                icon={Clock}
                options={granularities()}
                value={granularity}
                onChange={setGranularity}
                isOptionDisabled={v =>
                  barsBlockedReason(insightType, v) ??
                  (isRetention ? rowsBlockedReason(retentionDays, v) : null) ??
                  granularityDisabledReason(v, timeRange)
                }
              />
              {isRetention && (
                <ColumnsMenu
                  value={retentionDays}
                  onChange={updateRetention}
                  isOpenEnded={isOpenEnded(eventFilters.entries, retentionOptions)}
                  granularity={granularity}
                  timeRange={timeRange}
                />
              )}
              {drawsTrends && viewChip}
              {(drawsOverDates || isNewAndLost) && (
                <OptionChip
                  label={t`compare`}
                  icon={History}
                  options={[
                    { label: t`Previous period`, value: 'prior' },
                    { label: t`Off`, value: 'off' },
                  ]}
                  value={comparing ? 'prior' : 'off'}
                  onChange={value => setComparePrior(value === 'prior')}
                  isOptionDisabled={value => (value === 'prior' ? compareBlocked : null)}
                />
              )}
              {(showOverTime || (drawsTrends && takesAnalysis)) && (
                <AnalysisMenu
                  viz={ownLook.options}
                  view={showOverTime ? 'line' : viewMode}
                  granularity={granularity}
                  buckets={resultKey === queryKey ? countBuckets() : undefined}
                  autoLimit={autoLimit}
                  spec={tileSpec ?? askedSpec}
                  onChange={next => setLook(last => ({ ...last, options: withOptions(last.options, next) }))}
                  onUsualRange={setUsualRange}
                />
              )}
              {hasNotes && <NotesControl timeline={{ id: timelineId, open: timelineOpen, toggle: toggleTimeline }} />}
            </>
          )}
        </div>

        <div className="space-y-1">
          {isUserFlow ? (
            <UserFlowControls
              config={userFlowConfig}
              onChange={setUserFlowConfig}
              schema={schema}
              schemaError={schemaError}
              events={schema?.events}
              unseen={unseen}
            />
          ) : (
            <>
              <EventFilterBar
                filtersAtom={eventFilters.filtersAtom}
                events={schema?.events}
                schema={schema}
                schemaError={schemaError}
                showLetters={!isTopK && !isMap && !addsUp}
                rowNames={addsUp ? totalsRowNames() : undefined}
                anyEvent={isRetention}
                allowAnyEvent={takesAnyEvent(insightType)}
                onlyRow={isSessions}
                seriesColors={eventFilterColors}
                getEventColor={getEventColorDot}
                unseen={unseen}
                offersSaved={takesSavedEvents(askedType)}
                renderRowExtra={renderRowExtra}
                maxEvents={maxEvents}
                capReason={eventCapReason(askedType)}
                extraRows={
                  <>
                    {isTrends ? <FormulaRows formulas={formulas} rows={sentEntries.length} /> : null}
                    {ofSpend ? (
                      <SpendRow
                        retention={retention}
                        breakdowns={breakdowns}
                        events={schema?.events}
                        schema={schema}
                        schemaError={schemaError}
                        getEventColor={getEventColorDot}
                        unseen={unseen}
                      />
                    ) : null}
                  </>
                }
                addActions={
                  isTrends && !isWeekdayHour && sentEntries.length > 0 ? <AddFormulaButton formulas={formulas} /> : null
                }
              />
              {isFunnel && (
                <FunnelControls
                  options={funnelOptions}
                  onChange={setFunnelOptions}
                  showStepTiming={!showFunnelTiming}
                  overTime={showOverTime ? { granularity, autoLimit } : undefined}
                  kindSchemas={kindSchemas}
                  kindError={kindError}
                />
              )}
              {showOverTime && (
                // As high before the server has said how long everybody gets. In one text, as a page translator keeps
                // the old one of several.
                <p className="min-h-4 text-xs text-muted-foreground">
                  {everyoneGets
                    ? [
                        eachText(formatWholeSpan(everyoneGets), granularity),
                        funnelOptions.sameProperties.length === 0 && onceText(),
                      ]
                        .filter(Boolean)
                        .join(sentenceGap())
                    : null}
                </p>
              )}
              {isRetention && !addsUp && (
                <RowsHint
                  more={
                    <>
                      <Trans>
                        Use up to two events: people start with A and come back with B. Without B, A counts for both.
                      </Trans>
                      {filtersLookAtFirst ? <FiltersLookAtA /> : null}
                    </>
                  }
                >
                  {optionsHint(retentionOptions.join, retentionDays) ?? (
                    <>
                      <Trans>Retention supports up to 2 events (A = start, B = return).</Trans>
                      {sentenceGap()}
                      <Trans>To add up what people spend or do instead, change the measure of B.</Trans>
                    </>
                  )}
                </RowsHint>
              )}
              {isNewAndLost && (
                <RowsHint more={t`Lost isn't forever: whoever returns later counts as back after a break.`}>
                  {whoIsWho(granularity)}
                </RowsHint>
              )}
              {addsUp && (
                <RetentionTotalsHint
                  join={retentionOptions.join}
                  days={retentionDays}
                  granularity={granularity}
                  ofSpend={ofSpend}
                />
              )}
              {isSessions && <SessionsHint />}
              {(isTopK || isMap) && (
                <RowsHint
                  more={
                    isMap
                      ? t`Optionally scope the map to a single event (with per-event filters). Without a scope, all events participate.`
                      : t`Optionally scope the ranking to a single event (with per-event filters). Without a scope, all events participate.`
                  }
                >
                  {isMap
                    ? t`Event scope is optional. Leave empty to map all events.`
                    : t`Event scope is optional. Leave empty to rank across all events.`}
                </RowsHint>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {propFilters.map((f, i) => (
            <FilterChip
              key={`f-${i}`}
              filter={f}
              onRemove={() => removeFilter(i)}
              onUpdate={next => updateFilter(i, next)}
            />
          ))}
          <FilterBuilder
            schema={globalSchema}
            schemaError={globalSchemaError}
            visitsOf={schema}
            onAdd={addFilter}
            disabled={limitReached(propFilters.length, QUERY_LIMITS.groupFilters, 'filters')}
          />
          {(cookielessMatters || cookielessBlocked) && (
            <IncludeCookielessToggle
              includeCookieless={includeCookieless}
              personBased={cookielessPersonBased}
              addsUp={addsUp}
              byTry={askedSpec.sameProperties.length > 0}
              blocked={cookielessBlocked}
              onChange={setIncludeCookieless}
            />
          )}
          <IncludeBotsToggle includeBots={includeBots} forced={botsForced} onChange={setIncludeBots} />
          {(takesBreakdowns || isNewAndLost) && (
            <>
              {(propFilters.length > 0 || splits.length > 0) && <span className="h-4 w-px bg-border mx-0.5" />}
              {splits.map(prop => (
                <BreakdownChip
                  key={prop}
                  property={prop}
                  onRemove={() => splitBy(breakdowns.filter(other => other !== prop))}
                />
              ))}
              {isFunnel && breakdowns.length > 0 && validEntries.length > 1 && (
                <BreakdownStepChip
                  rows={validEntries}
                  breakdowns={breakdowns}
                  schemaOf={schemaOf}
                  nameOf={nameOf}
                  value={breakdownStep}
                  onChange={pickBreakdownStep}
                />
              )}
              <BreakdownBuilder
                // One step of a funnel is enough to have it.
                schema={isFunnel ? anySchema : globalSchema}
                schemaError={globalSchemaError}
                breakdowns={splits}
                onAdd={prop => splitBy([...breakdowns, prop])}
                onRemove={prop => splitBy(breakdowns.filter(other => other !== prop))}
                disabled={noBreakdownReason ? { reason: noBreakdownReason } : undefined}
              />
            </>
          )}
        </div>
      </div>

      {/* Its notes are read over the window and granularity of the result it draws, so while the next query runs they
          stay on the buckets on screen. */}
      <AnnotationsProvider
        range={queried?.range ?? timeRange}
        granularity={resultGranularity}
        chartQuery={noteChart}
        onZoom={handleTimeRangeChange}
        onShowFunnel={showOverTime && limit ? showBucketFunnel : undefined}
      >
        {/* Same tile shell as the overview and dashboard tiles: the chart is the page's one
            object, so it sits on the card surface rather than flush on the canvas. As in a tile, a chart can go by the
            box's width. */}
        <div className={cn('@container relative rounded-lg p-4', TILE_SURFACE)}>
          {((loading && !pending) || prior.loading) && (
            <Loader2 className="absolute top-1 right-1 size-3 animate-spin text-muted-foreground" />
          )}
          {/* A shared picture is cut to this box, so it holds the chart's top margin too. */}
          <div ref={chartRef} className="flow-root">
            <PartLinksProvider spec={noteChart} range={queried?.range}>
              <InsightsContent
                instead={
                  byLastStep && !findsStep ? (
                    <LastStepSplit
                      spec={askedSpec}
                      schemaOf={schemaOf}
                      nameOf={nameOf}
                      range={timeRange}
                      granularity={granularity}
                      exactStart={exactStart}
                    />
                  ) : undefined
                }
                limitReason={findsStep ? null : limitReason}
                limitHint={ofSaved?.hint}
                pending={pending || findsStep}
                stale={resultKey !== queryKey}
                error={error}
                retry={retry}
                unknownResultCase={unknownResultCase}
                resultCase={result.case}
                resultSeriesCount={resultSeriesCount}
                isRetention={isRetention}
                isTrends={drawsTrends}
                isUserFlow={isUserFlow}
                isHowOften={isHowOften}
                howOften={result.case === 'howOften' ? result.value : undefined}
                isNewAndLost={isNewAndLost}
                newAndLost={result.case === 'newAndLost' ? result.value : undefined}
                isWeekdayHour={isWeekdayHour}
                weekdayHour={result.case === 'weekdayHour' ? result.value : undefined}
                hasIncompleteNumericAggregation={hasIncompleteNumericAggregation}
                chartData={drawing.chartData}
                tableData={drawing.tableData}
                points={drawing.points}
                analysis={analysis}
                trends={trends}
                seriesNames={drawing.names}
                seriesColors={drawing.colors}
                seriesParts={drawing.parts}
                seriesAggregations={seriesAggregations}
                seriesTotals={result.case === 'trends' ? drawing.totals : undefined}
                lacksTotals={drawing.lacksTotals}
                recorded={result.case === 'trends' ? drawing.recorded : undefined}
                comparison={comparison}
                comparisonLabel={prior.label}
                comparisonEmpty={prior.empty}
                comparisonFailed={prior.failed}
                usual={usual}
                viewMode={viewMode}
                nestedTotals={nestedTotals}
                granularity={resultGranularity}
                breakdowns={resultBreakdowns}
                breakdownResponseLimit={resultSpec?.breakdownLimit ?? 0}
                retentionSeriesList={retentionSeriesList}
                retentionLabels={retentionLabels}
                retentionCohorts={retentionCohorts}
                coveredRange={queried?.coveredRange}
                counted={queried?.counted}
                funnelSeriesData={funnelSeriesData}
                funnelResult={funnelResult}
                timingPlot={showFunnelTiming ? timingPlot : undefined}
                onTimingPlot={pickTimingPlot}
                overTime={overTime}
                overTimeBefore={overTimeBefore}
                overTimeHelp={overTimeHelp}
                retentionLacks={retentionLacks}
                retentionResult={result.case === 'retention' ? result.value : undefined}
                resultSpec={resultSpec}
                nameOf={nameOf}
                unseen={unseen}
                alike={alike}
                onTakeAlike={alike ? takeAlike : undefined}
                movesOn={queried?.goesOn && !!timeRange?.label}
                valueFormat={valueFormat}
                spendHas={spendHas}
                onCurrency={addsUp ? showCurrency : undefined}
                onFilterSpend={ofSpend && spendHas ? filterSpend : undefined}
                userFlow={userFlow}
                pathEdits={pathEdits}
                hasSkippers={hasSkippers}
                isMap={isMap}
                mapIncompleteReason={mapIncomplete}
                isTopK={isTopK}
                topKRows={topKRows}
                topKDimension={resultSpec?.topK?.dimension}
                topKProperty={resultSpec?.topK?.property}
                topKMetric={resultSpec?.topK?.metric}
                topKOmitOthers={resultSpec?.topK?.omitOthers}
                topKIncompleteReason={topKIncomplete}
                userFlowIncompleteReason={userFlowIncomplete}
              />
            </PartLinksProvider>
          </div>
        </div>
        {hasNotes && timelineOpen && (
          <NotesTimeline
            id={timelineId}
            onClose={() => {
              document.getElementById(`${timelineId}-trigger`)?.focus()
              changeLook({ timelineOpen: false })
            }}
          />
        )}
      </AnnotationsProvider>
      <NotesPrint />
    </Page>
  )
}

export default Insights
