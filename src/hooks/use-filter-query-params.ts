import { plural, t } from '@lingui/core/macro'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type AggregationType,
  Granularity,
  InsightType,
  RetentionJoin,
  type RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { createEntry, serializeEntry } from '@/hooks/use-event-filters'
import { refreshTimeRange, TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { type FunnelPeople, readFunnelPeople, writeFunnelPeople } from '@/lib/funnel-people'
import { clampGranularity } from '@/lib/granularity'
import { formatList } from '@/lib/intl'
import { type PathPeople, readPathPeople, writePathPeople } from '@/lib/path-people'
import { QUERY_LIMITS } from '@/lib/query-limits'
import { type EventSort, eventSortParamValue, parseEventSortParam } from '@/pages/routegen/events/_sort'
import { ADDED_UP, TREND_AGGREGATIONS, viewModes } from '@/pages/routegen/insights/constants'
import { isChosen, takesAnyEvent } from '@/pages/routegen/insights/event-rows'
import { MAX_EXPRESSION_LENGTH, MAX_FORMULAS, MAX_NAME_LENGTH, reletter } from '@/pages/routegen/insights/formula'
import {
  createFormula,
  type FormulaEntry,
  type WrittenFormula,
  writtenFormulas,
} from '@/pages/routegen/insights/formula-state'
import { type FunnelOptions, readConversionWindow, readSameProperties } from '@/pages/routegen/insights/funnel-options'
import {
  type Chart,
  hasViews,
  type Look,
  lookOf,
  PLAIN_LOOK,
  readOptions,
  writeOptions,
} from '@/pages/routegen/insights/look'
import { type MapState, normalizeMapState } from '@/pages/routegen/insights/map'
import { parseDayRanges } from '@/pages/routegen/insights/retention-days'
import {
  parseSpecRetention,
  type RetentionOptions,
  serializeRetentionOptions,
} from '@/pages/routegen/insights/retention-options'
import { isSessionMeasure } from '@/pages/routegen/insights/sessions'
import { normalizeTopKState, type TopKState } from '@/pages/routegen/insights/top-k'
import {
  DEFAULT_USER_FLOW_CONFIG,
  parseSerializedUserFlowConfig,
  serializeUserFlowConfig,
  type UserFlowConfig,
} from '@/pages/routegen/insights/user-flow'
import { type ProfileSort, parseProfileSortParam, profileSortParamValue } from '@/pages/routegen/profiles/_sort'

const VALID_INSIGHT_TYPES = [
  InsightType.TRENDS,
  InsightType.SESSION_STATS,
  InsightType.FUNNEL,
  InsightType.RETENTION,
  InsightType.NEW_AND_LOST,
  InsightType.HOW_OFTEN,
  InsightType.USER_FLOW,
  InsightType.TOP_K,
  InsightType.MAP,
  InsightType.WEEKDAY_HOUR,
]
const VALID_GRANULARITIES = [Granularity.HOUR, Granularity.DAY, Granularity.WEEK, Granularity.MONTH]
const VALID_JOINS = [RetentionJoin.FIRST_IN_RANGE, RetentionJoin.FIRST_EVER]
const VALID_OPERATORS = new Set([
  FilterOperator.EQUALS,
  FilterOperator.NOT_EQUALS,
  FilterOperator.CONTAINS,
  FilterOperator.NOT_CONTAINS,
  FilterOperator.IN,
  FilterOperator.NOT_IN,
  FilterOperator.IS_SET,
  FilterOperator.IS_NOT_SET,
  FilterOperator.GT,
  FilterOperator.GTE,
  FilterOperator.LT,
  FilterOperator.LTE,
  FilterOperator.BETWEEN,
  FilterOperator.NOT_BETWEEN,
])

const EVENT_FILTERS_PARAM = 'ef'
const FORMULAS_PARAM = 'fm'
const PROP_FILTERS_PARAM = 'pf'
const INSIGHT_TYPE_PARAM = 'it'
const COMPARE_PARAM = 'compare'
export const GRANULARITY_PARAM = 'gr'
export const TIME_FROM_PARAM = 'tf'
export const TIME_TO_PARAM = 'tt'
const EXACT_START_PARAM = 'xf'
const BREAKDOWNS_PARAM = 'bd'
const BREAKDOWN_LIMIT_PARAM = 'bl'
const BREAKDOWN_STEP_PARAM = 'bs'
const NEST_BREAKDOWNS_PARAM = 'nb'
const USUAL_RANGE_PARAM = 'ur'
const USER_FLOW_PARAM = 'uf'
const FUNNEL_WINDOW_PARAM = 'fw'
const FUNNEL_TIMING_PARAM = 'ft'
const FUNNEL_PROPERTY_PARAM = 'fp'
const FUNNEL_POINTS_PARAM = 'fo'
// Whom of a funnel the people list has. The others that begin with an f are for the funnel that Insights draws.
const FUNNEL_PEOPLE_PARAM = 'fn'
const TOP_K_PARAM = 'tk'
const MAP_PARAM = 'mp'
const RETENTION_PARAM = 'rt'
// How the chart is drawn. The view is written by its name in ViewMode, and the options as the proto's JSON.
const VIEW_PARAM = 'vw'
const OPTIONS_PARAM = 'vo'
const FUNNEL_VIEW_PARAM = 'fv'
const FUNNEL_PLOT_PARAM = 'fl'
const TIMELINE_PARAM = 'tl'
// The people at a place in a flow, whom Profiles lists.
const PATH_PEOPLE_PARAM = 'pn'
export const INCLUDE_BOTS_PARAM = 'bots'
const INCLUDE_COOKIELESS_PARAM = 'cookieless'
const PROFILE_SORT_PARAM = 'sort'
// The events list's sort. Not `sort`: every page reads that one as a profile sort and drops it when it has none.
const EVENT_SORT_PARAM = 'es'

export const BREAKDOWN_MAX = 5
export const BREAKDOWN_RESPONSE_LIMIT = 25

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')
const isListOperator = (operator: FilterOperator) =>
  operator === FilterOperator.IN || operator === FilterOperator.NOT_IN
const isRangeOperator = (operator: FilterOperator) =>
  operator === FilterOperator.BETWEEN || operator === FilterOperator.NOT_BETWEEN

const VALID_SOURCES = new Set([
  PropertySource.AUTO,
  PropertySource.CUSTOM,
  PropertySource.PROFILE,
  PropertySource.SESSION_ENTRY,
  PropertySource.SESSION_EXIT,
])

type ParsedBaseFilter = {
  property: string
  source: PropertySource
  operator: FilterOperator
}

const parseBaseFilter = (value: unknown): ParsedBaseFilter | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.property !== 'string' || !v.property || typeof v.operator !== 'number') return null
  if (!VALID_OPERATORS.has(v.operator as FilterOperator)) return null
  const source =
    typeof v.source === 'number' && VALID_SOURCES.has(v.source as PropertySource)
      ? (v.source as PropertySource)
      : PropertySource.UNSPECIFIED
  return { property: v.property, source, operator: v.operator as FilterOperator }
}

const normalizeSingle = (base: ParsedBaseFilter, rawValue: unknown): ActiveFilter | null => {
  if (typeof rawValue !== 'string') return null
  if (isRangeOperator(base.operator)) return null
  if (isListOperator(base.operator)) {
    const next = rawValue.trim()
    return { ...base, kind: 'multi', values: next ? [next] : [] }
  }
  return { ...base, kind: 'single', value: rawValue }
}

const normalizeMulti = (base: ParsedBaseFilter, rawValues: unknown): ActiveFilter | null => {
  if (!isStringArray(rawValues)) return null
  if (isListOperator(base.operator)) return { ...base, kind: 'multi', values: rawValues }
  return null
}

const normalizeRange = (base: ParsedBaseFilter, rawMin: unknown, rawMax: unknown): ActiveFilter | null => {
  if (!isRangeOperator(base.operator)) return null
  if (typeof rawMin !== 'string' || typeof rawMax !== 'string') return null
  if (!rawMin.trim() || !rawMax.trim()) return null
  return { ...base, kind: 'range', min: rawMin, max: rawMax }
}

const parseActiveFilter = (value: unknown): ActiveFilter | null => {
  const base = parseBaseFilter(value)
  if (!base) return null

  const v = value as Record<string, unknown>
  if (v.kind === 'presence') return { ...base, kind: 'presence' }
  if (v.kind === 'single') return normalizeSingle(base, v.value)
  if (v.kind === 'multi') return normalizeMulti(base, v.values)
  if (v.kind === 'range') return normalizeRange(base, v.min, v.max)
  return null
}

const countsAsEvent = (value: unknown, allowEmptyKind: boolean) => {
  const kind = value && typeof value === 'object' ? (value as Record<string, unknown>).kind : undefined
  return typeof kind === 'string' && (allowEmptyKind || kind.trim() !== '')
}

// Of an event that Retention adds up. One without it asks who came back.
const parseRetentionMeasure = (value: unknown) => {
  const measure = value && typeof value === 'object' ? (value as Record<string, unknown>).retentionMeasure : undefined
  return ADDED_UP.has(measure) ? (measure as RetentionMeasure) : undefined
}

const parseSessionMetric = (value: object) => {
  const { sessionMetric } = value as Record<string, unknown>
  return isSessionMeasure(sessionMetric) ? sessionMetric : undefined
}

const parseEventFilterEntry = (value: unknown, allowEmptyKind: boolean): EventFilterEntry | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.kind !== 'string' || !Array.isArray(v.filters)) return null
  const kind = v.kind.trim()
  if (!kind && !allowEmptyKind) return null
  const filters = v.filters.map(parseActiveFilter).filter(Boolean) as ActiveFilter[]
  const aggregation = TREND_AGGREGATIONS.has(v.aggregation) ? (v.aggregation as AggregationType) : undefined
  const aggregationProperty = typeof v.aggregationProperty === 'string' ? v.aggregationProperty.trim() : ''
  return createEntry(kind, {
    filters,
    aggregation,
    ...(aggregationProperty ? { aggregationProperty } : {}),
    percentile: typeof v.percentile === 'number' ? v.percentile : undefined,
    hidden: v.hidden === true,
    retentionMeasure: parseRetentionMeasure(value),
    sessionMetric: parseSessionMetric(value),
    perKind: v.perKind === true,
  })
}

const isStringRecord = (value: unknown): value is Record<string, string> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && isStringArray(Object.values(value))

// Those of them that can be read.
const parseRetentionOptions = (value: object): Partial<RetentionOptions> => {
  const { spend, spendProperties, join, onOrAfter, rollingDays, dayRanges } = value as Record<string, unknown>
  const spendEntry = parseEventFilterEntry(spend, true)
  const knownJoin = VALID_JOINS.find(valid => valid === join)
  const knownRanges = parseDayRanges(dayRanges)
  return {
    ...(spendEntry && { spend: spendEntry }),
    ...(isStringRecord(spendProperties) && { spendProperties }),
    ...(knownJoin && { join: knownJoin }),
    ...(onOrAfter === true && { onOrAfter }),
    ...(rollingDays === true && { rollingDays }),
    ...(knownRanges && { dayRanges: knownRanges }),
  }
}

// The proto's limits, which the editor's inputs keep to too.
const parseFormulaEntry = (value: unknown): FormulaEntry | null => {
  if (!value || typeof value !== 'object') return null
  const { expression, name = '' } = value as Record<string, unknown>
  if (typeof expression !== 'string' || !expression.trim() || expression.length > MAX_EXPRESSION_LENGTH) return null
  if (typeof name !== 'string' || name.length > MAX_NAME_LENGTH) return null
  return createFormula(expression, name)
}

const parseJSONParam = (raw: string | null): unknown => {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch (err) {
    console.warn('Failed to parse query param JSON:', raw, err)
    return null
  }
}

export const setOrDelete = (url: URL, key: string, value: string | undefined) => {
  if (value === undefined) {
    url.searchParams.delete(key)
    return
  }
  url.searchParams.set(key, value)
}

export const replaceUrlIfChanged = (url: URL, state = window.history.state) => {
  const next = `${url.pathname}${url.search}${url.hash}`
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
  if (next === current && state === window.history.state) return
  try {
    window.history.replaceState(state, '', next)
  } catch (error) {
    // Safari refuses more than 100 in ten seconds, which a key held down in a field gets to. An error here would take
    // the page with it, and the next change writes all of the address anyway.
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error
  }
}

// An address holds a period's two times, not its name. The name stays with them in the page's entry in the browser's
// history. So "Last 7 days" goes on with the clock once the page is loaded again, while a link means those very days.
const named = ({ from, to }: TimeRange, label: string) => `${from.getTime()} ${to.getTime()} ${label}`

const stateWithName = (range: TimeRange | undefined) => {
  const { state } = window.history
  const namedRange = range?.label && named(range, range.label)
  return state?.namedRange === namedRange ? state : { ...state, namedRange }
}

const withName = (range: TimeRange) => {
  const preset = TIME_RANGE_PRESETS.find(({ label }) => named(range, label) === window.history.state?.namedRange)
  return preset ? refreshTimeRange({ ...range, label: preset.label }) : range
}

// Without an address it reads the page's own, whose period can have a name.
export const readTimeGranularityQueryParams = (search?: string) => {
  const params = new URLSearchParams(search ?? window.location.search)
  const rawGranularityParam = params.get(GRANULARITY_PARAM)
  const rawTimeFromParam = params.get(TIME_FROM_PARAM)
  const rawTimeToParam = params.get(TIME_TO_PARAM)
  const rawGranularity = rawGranularityParam === null ? NaN : Number(rawGranularityParam)
  const rawTimeFrom = rawTimeFromParam === null ? NaN : Number(rawTimeFromParam)
  const rawTimeTo = rawTimeToParam === null ? NaN : Number(rawTimeToParam)

  const granularity = VALID_GRANULARITIES.includes(rawGranularity) ? (rawGranularity as Granularity) : undefined
  const from = new Date(rawTimeFrom)
  const to = new Date(rawTimeTo)
  // Never true of a date that doesn't exist: one left out, or a number past the last day a date can hold.
  const inAddress: TimeRange | undefined = from <= to ? { from, to } : undefined
  const timeRange = inAddress && search === undefined ? withName(inAddress) : inAddress

  // The period can have grown since, as this month does.
  return { granularity: granularity && clampGranularity(granularity, timeRange), timeRange }
}

// Any other number means the page's own, so that the rest of a chart is still read.
const readBreakdownLimit = (params: URLSearchParams) => {
  const limit = Number(params.get(BREAKDOWN_LIMIT_PARAM))
  const isLimit = Number.isInteger(limit) && limit >= 1 && limit <= (QUERY_LIMITS.splitValues ?? 0)
  return isLimit ? limit : BREAKDOWN_RESPONSE_LIMIT
}

// How the chart is drawn, as far as its kind has it, and what of that couldn't be read. Two views ask the server for
// something else, so the address has them as that.
const readLook = (params: URLSearchParams, chart: Chart, nestBreakdowns: boolean) => {
  const lost: string[] = []
  const rawView = params.get(VIEW_PARAM)
  let view = viewModes(chart.insightType === InsightType.SESSION_STATS).find(({ value }) => value === rawView)?.value
  if (rawView && !view && hasViews(chart)) lost.push(t`view`)
  if (nestBreakdowns) view = 'sunburst'
  if (chart.insightType === InsightType.WEEKDAY_HOUR) view = 'weekday-hour'

  const rawOptions = params.get(OPTIONS_PARAM)
  const { options, isWhole } = readOptions(chart, rawOptions ? parseJSONParam(rawOptions) : {})
  if (!isWhole) lost.push(t`chart options`)

  const look = lookOf(chart, {
    view: view ?? PLAIN_LOOK.view,
    options,
    funnelView: params.get(FUNNEL_VIEW_PARAM) === 'timing' ? 'timing' : 'conversion',
    timingPlot: params.get(FUNNEL_PLOT_PARAM) === 'box' ? 'box' : 'violin',
    timelineOpen: params.get(TIMELINE_PARAM) === '1',
  })
  return { look, lost }
}

const setTimeGranularityParams = (
  url: URL,
  opts?: {
    granularity?: Granularity
    timeRange?: TimeRange
  },
) => {
  setOrDelete(
    url,
    GRANULARITY_PARAM,
    opts?.granularity !== undefined && opts.granularity !== Granularity.UNSPECIFIED
      ? String(opts.granularity)
      : undefined,
  )

  setOrDelete(url, TIME_FROM_PARAM, opts?.timeRange ? String(opts.timeRange.from.getTime()) : undefined)
  setOrDelete(url, TIME_TO_PARAM, opts?.timeRange ? String(opts.timeRange.to.getTime()) : undefined)
}

export const writeTimeGranularityQueryParams = (opts?: { granularity?: Granularity; timeRange?: TimeRange }) => {
  const url = new URL(window.location.href)
  setTimeGranularityParams(url, opts)
  replaceUrlIfChanged(url, stateWithName(opts?.timeRange))
}

export const readFilterQueryParams = (
  search?: string,
  { anyEvent = false, defaultInsightType }: { anyEvent?: boolean; defaultInsightType?: InsightType } = {},
) => {
  const params = new URLSearchParams(search ?? window.location.search)
  const rawEventFilters = parseJSONParam(params.get(EVENT_FILTERS_PARAM))
  const rawPropFilters = parseJSONParam(params.get(PROP_FILTERS_PARAM))
  const rawInsightTypeParam = params.get(INSIGHT_TYPE_PARAM)
  const rawInsightType = rawInsightTypeParam === null ? NaN : Number(rawInsightTypeParam)
  const insightType = VALID_INSIGHT_TYPES.includes(rawInsightType) ? (rawInsightType as InsightType) : undefined
  const { granularity, timeRange } = readTimeGranularityQueryParams(search)

  const hasEf = params.has(EVENT_FILTERS_PARAM)
  const hasPf = params.has(PROP_FILTERS_PARAM)
  const hasBd = params.has(BREAKDOWNS_PARAM)
  const hasTk = params.has(TOP_K_PARAM)
  const hasMp = params.has(MAP_PARAM)

  const rawBreakdowns = parseJSONParam(params.get(BREAKDOWNS_PARAM))
  const rawEvents: unknown[] = Array.isArray(rawEventFilters) ? rawEventFilters : []
  const isRetention = insightType === InsightType.RETENTION
  const isSessions = insightType === InsightType.SESSION_STATS
  const allEventRows = takesAnyEvent(insightType ?? defaultInsightType)
  // A retention that adds up can keep a place for an event that has yet to be picked. A chart of sessions keeps its
  // measure in the row.
  const keepsPlaces = anyEvent || allEventRows || isSessions || (isRetention && rawEvents.some(parseRetentionMeasure))
  const parsedEvents = rawEvents.map(event => {
    const entry = parseEventFilterEntry(event, keepsPlaces || isRetention)
    return keepsPlaces || isChosen(entry) ? entry : null
  })
  const eventFilters = parsedEvents.filter(Boolean) as EventFilterEntry[]
  // A row that fails to parse moves the later formulas' letters up.
  const writtenRows = parsedEvents.filter((_, index) => countsAsEvent(rawEvents[index], allEventRows))
  const keptRows = writtenRows.filter(Boolean)
  const rawFormulas = parseJSONParam(params.get(FORMULAS_PARAM))
  const formulas = Array.isArray(rawFormulas)
    ? (rawFormulas.map(parseFormulaEntry).filter(Boolean) as FormulaEntry[])
        .slice(0, MAX_FORMULAS)
        .map(formula => ({ ...formula, expression: reletter(formula.expression, writtenRows, keptRows) }))
    : []
  const propFilters = Array.isArray(rawPropFilters)
    ? (rawPropFilters.map(parseActiveFilter).filter(Boolean) as ActiveFilter[])
    : []
  const validBreakdowns = Array.isArray(rawBreakdowns)
    ? rawBreakdowns.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : []
  const breakdowns = Array.from(new Set(validBreakdowns)).slice(0, BREAKDOWN_MAX)

  const droppedEvents = Array.isArray(rawEventFilters) ? rawEventFilters.length - eventFilters.length : 0
  const droppedProps = Array.isArray(rawPropFilters) ? rawPropFilters.length - propFilters.length : 0
  const droppedBreakdowns = Array.isArray(rawBreakdowns) ? rawBreakdowns.length - breakdowns.length : 0

  const warnings: string[] = []
  if (hasEf && params.get(EVENT_FILTERS_PARAM) && eventFilters.length === 0) {
    warnings.push(t`event filters`)
  } else if (droppedEvents > 0) {
    warnings.push(plural(droppedEvents, { one: '# event filter', other: '# event filters' }))
  }
  if (hasPf && params.get(PROP_FILTERS_PARAM) && propFilters.length === 0) {
    warnings.push(t`property filters`)
  } else if (droppedProps > 0) {
    warnings.push(plural(droppedProps, { one: '# property filter', other: '# property filters' }))
  }
  if (hasBd && params.get(BREAKDOWNS_PARAM) && breakdowns.length === 0 && validBreakdowns.length === 0) {
    warnings.push(t`breakdowns`)
  } else if (droppedBreakdowns > 0) {
    const capHit = new Set(validBreakdowns).size > BREAKDOWN_MAX
    warnings.push(
      capHit
        ? plural(droppedBreakdowns, {
            one: `# breakdown (max ${BREAKDOWN_MAX})`,
            other: `# breakdowns (max ${BREAKDOWN_MAX})`,
          })
        : plural(droppedBreakdowns, { one: '# breakdown', other: '# breakdowns' }),
    )
  }
  if (params.get(FORMULAS_PARAM) && (!Array.isArray(rawFormulas) || formulas.length < rawFormulas.length)) {
    warnings.push(t`formulas`)
  }
  const rawTopK = parseJSONParam(params.get(TOP_K_PARAM))
  const topK =
    rawTopK && typeof rawTopK === 'object' && !Array.isArray(rawTopK)
      ? normalizeTopKState(rawTopK as Record<string, unknown>)
      : undefined
  // Surface a malformed/unusable `tk` like every other restorable param instead
  // of silently falling back to the default ranking.
  if (hasTk && params.get(TOP_K_PARAM) && !topK) warnings.push(t`ranking`)

  const rawMap = parseJSONParam(params.get(MAP_PARAM))
  const map =
    rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)
      ? normalizeMapState(rawMap as Record<string, unknown>)
      : undefined
  if (hasMp && params.get(MAP_PARAM) && !map) warnings.push(t`map`)

  const rawRetention = parseJSONParam(params.get(RETENTION_PARAM))
  const readRetention =
    rawRetention && typeof rawRetention === 'object' && !Array.isArray(rawRetention)
      ? parseRetentionOptions(rawRetention)
      : undefined
  if (
    params.get(RETENTION_PARAM) &&
    (!readRetention || Object.keys(readRetention).length < Object.keys(rawRetention ?? {}).length)
  ) {
    warnings.push(t`retention options`)
  }

  const rawUserFlow = parseJSONParam(params.get(USER_FLOW_PARAM))
  const restoredUserFlow = parseSerializedUserFlowConfig(rawUserFlow)
  const userFlowConfig = restoredUserFlow ?? DEFAULT_USER_FLOW_CONFIG
  // Same rule as `tk` above. This has to be collected before `parseWarning` is assembled: it
  // used to sit below it, so a warning pushed here could never reach the toast.
  if (params.get(USER_FLOW_PARAM) && !restoredUserFlow) warnings.push(t`user flow`)

  const isFunnel = insightType === InsightType.FUNNEL
  const rawWindow = isFunnel ? params.get(FUNNEL_WINDOW_PARAM) : null
  const rawTiming = isFunnel ? params.get(FUNNEL_TIMING_PARAM) : null
  const rawProperty = isFunnel ? params.get(FUNNEL_PROPERTY_PARAM) : null
  const conversionWindow = rawWindow === null ? undefined : readConversionWindow(rawWindow)
  const sameProperties = rawProperty === null ? [] : readSameProperties(rawProperty)
  if (rawWindow !== null && !conversionWindow) warnings.push(t`Conversion window`)
  if (rawTiming !== null && rawTiming !== '0' && rawTiming !== '1') warnings.push(t`Step timing`)
  if (!sameProperties) warnings.push(t({ message: 'Count once per', context: 'a name or "Person" follows' }))
  // The last step is one too: no server takes it, and the page says so.
  const rawStep = isFunnel && breakdowns.length > 0 ? params.get(BREAKDOWN_STEP_PARAM) : null
  const steps = eventFilters.filter(({ kind }) => kind).map((_, index) => index + 1)
  const breakdownStep = steps.find(step => String(step) === rawStep)
  if (rawStep !== null && !breakdownStep) warnings.push(t`breakdown step`)

  const includePoints = isFunnel && params.get(FUNNEL_POINTS_PARAM) === '1'
  const nestBreakdowns = params.get(NEST_BREAKDOWNS_PARAM) === '1'
  const chart = { insightType: insightType ?? defaultInsightType ?? InsightType.UNSPECIFIED, includePoints }
  const { look, lost: lostLook } = readLook(params, chart, nestBreakdowns)
  warnings.push(...lostLook)

  const rawFunnelPeople = params.get(FUNNEL_PEOPLE_PARAM)
  const funnelPeople = readFunnelPeople(rawFunnelPeople)
  if (rawFunnelPeople && !funnelPeople) warnings.push(t`funnel`)

  const rawPathPeople = params.get(PATH_PEOPLE_PARAM)
  const pathPeople = readPathPeople(rawPathPeople)
  if (rawPathPeople && !pathPeople) warnings.push(t`user flow`)

  // The profiles list's sort, same rule again: a value the list doesn't offer is reported, since the
  // page rewrites the param from what it restored.
  const rawProfileSort = params.get(PROFILE_SORT_PARAM)
  const profileSort = rawProfileSort ? parseProfileSortParam(rawProfileSort, eventFilters.length > 0) : undefined
  if (rawProfileSort && profileSort === undefined) warnings.push(t`sort`)
  const rawEventSort = params.get(EVENT_SORT_PARAM)
  const eventSort = rawEventSort ? parseEventSortParam(rawEventSort) : undefined
  if (rawEventSort && eventSort === undefined && !warnings.includes(t`sort`)) warnings.push(t`sort`)

  const lost = formatList(warnings)
  const parseWarning = lost ? t`Could not restore ${lost} from URL` : null

  return {
    eventFilters,
    formulas,
    propFilters,
    insightType,
    granularity,
    timeRange,
    exactStart: params.get(EXACT_START_PARAM) === '1',
    comparePrior: params.get(COMPARE_PARAM) === 'prior',
    breakdowns,
    breakdownStep,
    breakdownLimit: readBreakdownLimit(params),
    nestBreakdowns,
    includeUsualRange: params.get(USUAL_RANGE_PARAM) === '1',
    userFlowConfig,
    conversionWindow,
    includeStepTiming: rawTiming === '1',
    sameProperties: sameProperties ?? [],
    includePoints,
    look,
    topK,
    map,
    retention: { ...parseSpecRetention(), ...readRetention },
    pathPeople,
    includeCookieless: params.get(INCLUDE_COOKIELESS_PARAM) === '1',
    funnelPeople,
    profileSort,
    eventSort,
    parseWarning,
  }
}

type FilterQueryOptions = Partial<FunnelOptions> & {
  insightType?: InsightType
  formulas?: readonly WrittenFormula[]
  granularity?: Granularity
  timeRange?: TimeRange
  // Whether the chart starts where its dates do, and not with the whole bar that is in.
  exactStart?: boolean
  comparePrior?: boolean
  breakdowns?: string[]
  // The step of a funnel that the values of its breakdowns are from, counted from 1. None for step 1.
  breakdownStep?: number
  breakdownLimit?: number
  // Whether each breakdown splits the one before it, as a sunburst draws them.
  nestBreakdowns?: boolean
  includeUsualRange?: boolean
  look?: Look
  userFlowConfig?: UserFlowConfig
  topK?: TopKState
  map?: MapState
  retention?: RetentionOptions
  pathPeople?: PathPeople
  includeCookieless?: boolean
  funnelPeople?: FunnelPeople
  profileSort?: ProfileSort
  eventSort?: EventSort
}

// The url's search with a page's state in it, beside the params of others.
export const filterQuerySearch = (
  url: URL,
  {
    eventFilters,
    propFilters,
    ...opts
  }: FilterQueryOptions & { eventFilters: EventFilterEntry[]; propFilters: ActiveFilter[] },
) => {
  const next = new URL(url)

  const setJSONParam = (key: string, value: unknown[]) => {
    setOrDelete(next, key, value.length > 0 ? JSON.stringify(value) : undefined)
  }

  const formulas = writtenFormulas(opts.formulas ?? [])
  // Without a formula no event is hidden, and each of the two measures is one kind of chart's own.
  setJSONParam(
    EVENT_FILTERS_PARAM,
    eventFilters.map(entry =>
      serializeEntry({
        ...entry,
        hidden: formulas.length > 0 && entry.hidden,
        retentionMeasure: opts.insightType === InsightType.RETENTION ? entry.retentionMeasure : undefined,
        sessionMetric: opts.insightType === InsightType.SESSION_STATS ? entry.sessionMetric : undefined,
      }),
    ),
  )
  setJSONParam(FORMULAS_PARAM, formulas)
  setJSONParam(PROP_FILTERS_PARAM, propFilters)
  setJSONParam(BREAKDOWNS_PARAM, opts.breakdowns ?? [])

  setOrDelete(next, INSIGHT_TYPE_PARAM, opts.insightType !== undefined ? String(opts.insightType) : undefined)
  setOrDelete(next, COMPARE_PARAM, opts.comparePrior ? 'prior' : undefined)
  setOrDelete(
    next,
    USER_FLOW_PARAM,
    opts.insightType === InsightType.USER_FLOW && opts.userFlowConfig
      ? JSON.stringify(serializeUserFlowConfig(opts.userFlowConfig))
      : undefined,
  )
  setOrDelete(next, TOP_K_PARAM, opts.topK ? JSON.stringify(opts.topK) : undefined)
  setOrDelete(next, MAP_PARAM, opts.map ? JSON.stringify(opts.map) : undefined)
  const { insightType = InsightType.UNSPECIFIED, retention, breakdowns = [] } = opts
  const { breakdownLimit = BREAKDOWN_RESPONSE_LIMIT } = opts
  const hasOwnLimit = breakdowns.length > 0 && breakdownLimit !== BREAKDOWN_RESPONSE_LIMIT
  setOrDelete(next, BREAKDOWN_LIMIT_PARAM, hasOwnLimit ? String(breakdownLimit) : undefined)
  setOrDelete(next, NEST_BREAKDOWNS_PARAM, opts.nestBreakdowns ? '1' : undefined)
  setOrDelete(next, USUAL_RANGE_PARAM, opts.includeUsualRange ? '1' : undefined)
  const isFunnel = insightType === InsightType.FUNNEL
  setOrDelete(next, FUNNEL_WINDOW_PARAM, isFunnel ? opts.conversionWindow?.seconds.toString() : undefined)
  setOrDelete(next, FUNNEL_TIMING_PARAM, isFunnel && opts.includeStepTiming ? '1' : undefined)
  setOrDelete(next, FUNNEL_PROPERTY_PARAM, isFunnel ? opts.sameProperties?.[0] : undefined)
  setOrDelete(next, FUNNEL_POINTS_PARAM, isFunnel && opts.includePoints ? '1' : undefined)
  setOrDelete(
    next,
    BREAKDOWN_STEP_PARAM,
    isFunnel && breakdowns.length > 0 ? opts.breakdownStep?.toString() : undefined,
  )
  const chart = { insightType, includePoints: opts.includePoints === true }
  const { view, options, funnelView, timingPlot, timelineOpen } = lookOf(chart, opts.look ?? PLAIN_LOOK)
  const isAsked = opts.nestBreakdowns || insightType === InsightType.WEEKDAY_HOUR
  setOrDelete(next, VIEW_PARAM, isAsked || view === PLAIN_LOOK.view ? undefined : view)
  setOrDelete(next, OPTIONS_PARAM, options && writeOptions(options))
  setOrDelete(next, FUNNEL_VIEW_PARAM, funnelView === PLAIN_LOOK.funnelView ? undefined : funnelView)
  setOrDelete(next, FUNNEL_PLOT_PARAM, timingPlot === PLAIN_LOOK.timingPlot ? undefined : timingPlot)
  setOrDelete(next, TIMELINE_PARAM, timelineOpen ? '1' : undefined)
  setOrDelete(
    next,
    RETENTION_PARAM,
    retention && serializeRetentionOptions(insightType, eventFilters, retention, breakdowns),
  )
  setOrDelete(next, PATH_PEOPLE_PARAM, opts.pathPeople && writePathPeople(opts.pathPeople))
  // Opt-in only, same rule as `bots` below: absent and `cookieless=0` both mean excluded.
  setOrDelete(next, INCLUDE_COOKIELESS_PARAM, opts.includeCookieless ? '1' : undefined)
  const { funnelPeople, profileSort, eventSort } = opts
  setOrDelete(next, FUNNEL_PEOPLE_PARAM, funnelPeople && writeFunnelPeople(funnelPeople))
  setOrDelete(next, PROFILE_SORT_PARAM, profileSort && profileSortParamValue(profileSort, eventFilters.length > 0))
  setOrDelete(next, EVENT_SORT_PARAM, eventSort === undefined ? undefined : eventSortParamValue(eventSort))
  setTimeGranularityParams(next, opts)
  setOrDelete(next, EXACT_START_PARAM, opts.exactStart ? '1' : undefined)

  return next.search
}

// The params of a page's own state, without those of others: a campaign's, or the note a link opens. An empty state clears
// every param of a page but the bots switch's, and what is left then belongs to others.
export const pageSearch = (href = window.location.href) => {
  const url = new URL(href)
  const others = new URLSearchParams(filterQuerySearch(url, { eventFilters: [], propFilters: [] }))
  others.delete(INCLUDE_BOTS_PARAM)
  for (const key of others.keys()) url.searchParams.delete(key)
  return url.search
}

export const writeFilterQueryParams = (
  eventFilters: EventFilterEntry[],
  propFilters: ActiveFilter[],
  opts?: FilterQueryOptions,
) => {
  const url = new URL(window.location.href)
  url.search = filterQuerySearch(url, { ...opts, eventFilters, propFilters })
  replaceUrlIfChanged(url, stateWithName(opts?.timeRange))
}

// Narrow read/write for just the property-filters (`pf`) param. The Overview traffic-analytics view
// persists property filters but none of the other insights params, so it can't use the full
// read/writeFilterQueryParams (which own ef/it/bd/tk/tf/tt/gr too). Same param, JSON shape, and
// per-entry validation, so a `pf` written here means exactly what the Insights page reads.
//
// Reports how many entries failed to parse alongside the survivors: the caller rewrites the param from
// what it restored, so a silent drop edits the user's link out from under them with no way back. A
// present-but-unusable `pf` (not JSON, or not an array) counts as one drop.
export const readPropFiltersParam = (search = window.location.search) => {
  const rawParam = new URLSearchParams(search).get(PROP_FILTERS_PARAM)
  const parsed = parseJSONParam(rawParam)
  if (!Array.isArray(parsed)) return { filters: [] as ActiveFilter[], dropped: rawParam ? 1 : 0 }
  const filters = parsed.map(parseActiveFilter).filter(Boolean) as ActiveFilter[]
  return { filters, dropped: parsed.length - filters.length }
}

export const writePropFiltersParam = (filters: readonly ActiveFilter[]) => {
  const url = new URL(window.location.href)
  setOrDelete(url, PROP_FILTERS_PARAM, filters.length > 0 ? JSON.stringify(filters) : undefined)
  replaceUrlIfChanged(url)
}

// Only the opt-in is written, so an absent param and `bots=0` both mean hidden and a default-view
// link never accumulates the param. Making the writer emit `bots=0` would break that.
export const readIncludeBotsParam = (search = window.location.search) =>
  new URLSearchParams(search).get(INCLUDE_BOTS_PARAM) === '1'

export const writeIncludeBotsParam = (includeBots: boolean) => {
  const url = new URL(window.location.href)
  setOrDelete(url, INCLUDE_BOTS_PARAM, includeBots ? '1' : undefined)
  replaceUrlIfChanged(url)
}
