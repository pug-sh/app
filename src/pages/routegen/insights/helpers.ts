import { isFieldSet } from '@bufbuild/protobuf'
import { ph, t } from '@lingui/core/macro'
import {
  AggregationType,
  type FunnelSeries,
  type Granularity,
  type InsightQuerySpec,
  InsightType,
  type QueryRequest,
  type QueryResponse,
  SessionMetric,
  TopKQuery_Dimension,
  type TrendSeries,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { getIndexedColor, getSeriesColor, OTHERS_SERIES_COLOR, type SeriesColor } from '@/lib/event-colors'
import { nameComma } from '@/lib/intl'
import { emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { nameUnlisted } from '@/lib/saved-events'
import { tsToDate } from '@/lib/timestamp'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import { endsNow } from '../dashboards/stored-answers'
import type { BandRange, ChartBand } from './charts/common'
import { insightName } from './constants'
import { takesAnyEvent } from './event-rows'
import { ANY_SESSION_KIND, sessionMeasureName } from './sessions'
import type { Counted } from './still-counting'
import type { TopKState } from './top-k'

// How a series' per-bucket values collapse into the one number a KPI or a summary headline shows.
//
// Counts add across buckets; nothing else does. The same person active on two days is one unique
// user rather than two, and per-bucket averages, minimums and maximums don't add at all. For the
// user counts this is not a compromise but the only reading available: the series carry counts, not
// identities, so a range-wide unique total can't be recovered from them at any price; it would take
// its own query. A caller that shows an averaged number should name it as one.
//
// Total over AggregationType (`satisfies Record<...>`, as GRANULARITY_MAX_RANGE_MS does for
// Granularity): a new member without an entry is a compile error rather than a silent 'sum', which
// is the wrong answer for everything here that isn't already a count.
export type SeriesCollapse = 'sum' | 'avg' | 'avg-count' | 'min' | 'max' | 'given'

export const SERIES_COLLAPSE = {
  // A spec that never set an aggregation carries UNSPECIFIED (proto enums default to 0, so `??`
  // never sees it) and the backend reads that as TOTAL (insights/builder.go does the same coercion).
  [AggregationType.UNSPECIFIED]: 'sum',
  [AggregationType.TOTAL]: 'sum',
  [AggregationType.SUM]: 'sum',
  // A typical bucket's count of people: an average, which a headline prints as a whole number of them.
  [AggregationType.UNIQUE_USERS]: 'avg-count',
  [AggregationType.PER_USER_AVG]: 'avg',
  [AggregationType.AVG]: 'avg',
  [AggregationType.MIN]: 'min',
  [AggregationType.MAX]: 'max',
  // These have to be worked out of the events themselves: a median of medians is no median, and one value can be in
  // every bucket. So the server sends each series' total (see seriesTotal).
  [AggregationType.PERCENTILE]: 'given',
  [AggregationType.TRIMMED_AVG]: 'given',
  [AggregationType.MODE]: 'given',
  [AggregationType.DISTINCT]: 'given',
  [AggregationType.STDDEV]: 'given',
} as const satisfies Record<AggregationType, SeriesCollapse>

// Session specs carry no event rows, so their series collapse by metric instead, named as the
// AggregationType that behaves alike, which is what SERIES_COLLAPSE and the summary ladder read.
// Session counts add across buckets (a session lands in exactly one, keyed on its start: the same
// reasoning rankSessionBreakdown sums on); an average and a rate don't add at all. The average of its
// buckets is the only reading a series' points afford, and isn't the range's own, which rangeTotal
// has where the server sent one. Total over SessionMetric, as SERIES_COLLAPSE is over AggregationType.
const SESSION_METRIC_AGGREGATION = {
  // The server refuses it; here so the map stays a compile-time check.
  [SessionMetric.UNSPECIFIED]: AggregationType.TOTAL,
  [SessionMetric.SESSIONS]: AggregationType.TOTAL,
  [SessionMetric.AVG_DURATION]: AggregationType.AVG,
  [SessionMetric.BOUNCE_RATE]: AggregationType.AVG,
  [SessionMetric.ENTRY]: AggregationType.TOTAL,
  [SessionMetric.EXIT]: AggregationType.TOTAL,
  [SessionMetric.AVG_EVENTS_PER_SESSION]: AggregationType.AVG,
} as const satisfies Record<SessionMetric, AggregationType>

export const collapseValues = (values: number[], collapse: SeriesCollapse) => {
  if (collapse === 'given') return Number.NaN
  if (values.length === 0) return 0
  if (collapse === 'min') return Math.min(...values)
  if (collapse === 'max') return Math.max(...values)
  const total = values.reduce((sum, value) => sum + value, 0)
  if (collapse === 'avg' || collapse === 'avg-count') return total / values.length
  return total
}

/** A series' number for the whole range, where the server sends one: a month's average isn't that of its days'. */
export const rangeTotal = (series: TrendSeries) =>
  isFieldSet(series, TrendSeriesSchema.field.total) ? series.total : undefined

/** Whether only the server can say what a series comes to over the whole range. */
export const needsTotal = (aggregation: AggregationType) => SERIES_COLLAPSE[aggregation] === 'given'

/** Whether the server left that out, being too old to know the measure: it counted the events instead. */
export const lacksTotal = (series: TrendSeries, aggregation: AggregationType) =>
  needsTotal(aggregation) && rangeTotal(series) === undefined

/** What a series comes to over the whole range. */
export const seriesTotal = (series: TrendSeries, aggregation: AggregationType) =>
  rangeTotal(series) ??
  collapseValues(
    series.points.map(({ value }) => value),
    SERIES_COLLAPSE[aggregation],
  )

type EventAggregation = { kind: string; aggregation?: AggregationType }

// The index in spec.events of the event a series counts, or -1 for none. A backend older than event_index sends
// none, so its series go to the first event of their kind or the first Any event row.
export const seriesEventIndex = (series: TrendSeries, kinds: readonly string[]) => {
  if (isFieldSet(series, TrendSeriesSchema.field.eventIndex)) return series.eventIndex
  const named = kinds.indexOf(series.eventKind)
  return named >= 0 ? named : kinds.indexOf('')
}

// In the spec's event order, so each event's series sit together and the second of one kind reads "click (2)".
export const sortTrendSeries = (series: readonly TrendSeries[], kinds: readonly string[]) => {
  const rank = (entry: TrendSeries) => {
    const index = seriesEventIndex(entry, kinds)
    return index === -1 ? kinds.length : index
  }
  return [...series].sort((a, b) => rank(a) - rank(b))
}

export type SeriesAggregationResolver = (series: TrendSeries) => AggregationType

// Which event row's aggregation produced a given series.
//
// A resolver rather than an array of aggregations, because a positional array only describes the
// series list it was built from, and a KPI's comparison window is a separate query with its own
// series, which may differ in count and order (a breakdown value present in one window and not the
// other). Handing it the current window's indices is how a compare delta goes wrong.
const seriesAggregationResolver = (
  events: readonly EventAggregation[],
  sessionMetric?: SessionMetric,
): SeriesAggregationResolver => {
  // A session spec has no event rows at all: the metric owns every series it returns, under
  // whatever kind its scope stamped them with. Checked first: the row logic below would otherwise
  // take the empty row list down the "no row claims this" path and sum a rate.
  if (sessionMetric !== undefined) {
    const aggregation = SESSION_METRIC_AGGREGATION[sessionMetric]
    return () => aggregation
  }

  // A lone row owns every series in the response, whatever a breakdown split them into, and
  // whatever kind they came back under, which matters because `kind: ''` means "all events" and
  // those series can be named for the real kinds, matching no row by name.
  if (events.length === 1) {
    const only = events[0].aggregation ?? AggregationType.TOTAL
    return () => only
  }

  const kinds = events.map(entry => entry.kind)
  let warned = false
  return series => {
    const event = events[seriesEventIndex(series, kinds)]
    if (event) return event.aggregation ?? AggregationType.TOTAL
    // No row claims this series, so there is no honest answer to give. Summing is the only guess
    // available and it is the wrong one for every collapse above that isn't 'sum' (inflating by
    // roughly the bucket count), so don't let it pass unremarked.
    if (!warned) {
      warned = true
      console.error('Insights: no event row matches series', {
        index: series.eventIndex,
        kind: series.eventKind,
        rows: kinds,
      })
    }
    return AggregationType.TOTAL
  }
}

// Resolver for a proto spec, which is event-shaped or session-shaped. One call so a renderer that
// handles both can't read the events and quietly forget the session metric.
export const specAggregationResolver = (spec: InsightQuerySpec | undefined) =>
  seriesAggregationResolver(
    (spec?.events ?? []).map(entry => ({ kind: entry.event?.kind ?? '', aggregation: entry.aggregation })),
    spec?.session?.metric,
  )

// A count or sum of nothing is a real zero; an average, minimum or maximum of nothing has no value.
const ZERO_WHEN_EMPTY = new Set([
  AggregationType.UNSPECIFIED,
  AggregationType.TOTAL,
  AggregationType.SUM,
  AggregationType.UNIQUE_USERS,
  AggregationType.DISTINCT,
])

export const aggregationReadsAsZero = (aggregation: AggregationType) => ZERO_WHEN_EMPTY.has(aggregation)

// Each event row's, or a session spec's one, whose metric stands in for it.
export const specAggregations = (spec: InsightQuerySpec | undefined) =>
  spec?.session
    ? [SESSION_METRIC_AGGREGATION[spec.session.metric]]
    : (spec?.events ?? []).map(entry => entry.aggregation)

export const emptyReadsAsZero = (spec: InsightQuerySpec | undefined) => {
  const aggregations = specAggregations(spec)
  return aggregations.length > 0 && aggregations.every(aggregationReadsAsZero)
}

// The same for one session metric, as a SESSION_STATS answer carries several: its spec sets no single metric, which
// emptyReadsAsZero would read as a count.
export const sessionMetricReadsAsZero = (metric: SessionMetric) =>
  ZERO_WHEN_EMPTY.has(SESSION_METRIC_AGGREGATION[metric])

// An answer holds nothing after the request that made it came in: buckets past that are unknown, not zero.
export const answeredRange = (range: TimeRange, madeAt: Date | undefined) =>
  madeAt && madeAt < range.to ? { from: range.from, to: madeAt } : range

// A result stays up while the next one loads, so it carries the query and granularity it was asked for and, where an
// empty bucket reads as zero, the range its axis is filled out to. `asked` is the range as it was picked, with its
// name, and when it was asked for: a page can stay open for hours, and only a stored answer says when it was made.
export const resultFor = (
  request: QueryRequest,
  { result, computedAt, eventNames }: QueryResponse,
  asked?: Counted,
) => {
  const from = tsToDate(request.timeRange?.from)
  const to = tsToDate(request.timeRange?.to)
  const madeAt = tsToDate(computedAt) ?? asked?.at
  const coveredRange = from && to ? answeredRange({ from, to }, madeAt) : undefined
  return {
    result,
    // Of its saved events.
    eventNames,
    spec: request.spec,
    granularity: request.granularity,
    fillRange: emptyReadsAsZero(request.spec) ? coveredRange : undefined,
    coveredRange,
    // The window the result covers, which a chart drawing it draws.
    range: from && to ? { from, to } : undefined,
    // What tells which of its buckets weren't over.
    counted: asked && madeAt ? { range: asked.range, at: madeAt } : undefined,
    // Whether that goes on, so what comes in next is in it too.
    goesOn: !!to && endsNow(to),
  }
}

type ChartPoint = {
  date: Date
  values: number[]
}

// What a series, a cohort or a funnel's step is called when the answer has no name for it.
export const seriesName = (number: number) => t`Series ${number}`
export const cohortName = (number: number) => t`Cohort ${number}`
export const stepName = (number: number) => t`Step ${number}`

// An event can be several steps, as with two pages of a site, and each has a number of its own.
export const sortFunnelSteps = (steps: FunnelSeries['steps'], kindOrder: string[], nameOf = nameUnlisted) => {
  const left = [...steps]
  return kindOrder.map((kind, i) => {
    const at = left.findIndex(({ eventKind }) => eventKind === kind)
    const [step] = at < 0 ? [] : left.splice(at, 1)
    const name = nameOf(kind) || stepName(i + 1)
    return {
      name,
      ...(kind && kind !== name ? { kind } : undefined),
      count: Number(step?.total) || 0,
      ...(step?.timing ? { timing: step.timing } : undefined),
    }
  })
}

type StepCount = { readonly count: number }

export const hasFunnelData = (series: readonly { readonly steps: readonly StepCount[] }[]) =>
  series.some(({ steps }) => steps.some(({ count }) => count > 0))

// The percentage of a funnel's people who got to a step: of all who started, and of those at the step before it.
export const stepRates = (steps: readonly StepCount[], at: number) => {
  const rate = (whole: number) => (whole > 0 ? (steps[at].count / whole) * 100 : 0)
  return { fromStart: rate(steps[0].count), fromPrevious: at > 0 ? rate(steps[at - 1].count) : undefined }
}

export const othersLabel = () => t`(others)`

// A series with no breakdown keys is unsplit: the backend returns exactly one such
// series when the request asked for no breakdown. That is distinct from a requested
// breakdown that resolved to an empty value, which is a real bucket and must not be
// mistaken for the unsplit total.
export const hasBreakdown = (breakdown: Record<string, string>) => Object.keys(breakdown).length > 0

// A series has no is_others flag (top-k rows and flow nodes do), so its overflow is `$others` in every property.
export const isOthersBreakdown = (breakdown: Record<string, string>) =>
  hasBreakdown(breakdown) && Object.values(breakdown).every(value => value === '$others')

export const breakdownLabel = (breakdown: Record<string, string>, fallback: string) => {
  if (!hasBreakdown(breakdown)) return fallback
  if (isOthersBreakdown(breakdown)) return othersLabel()
  return Object.entries(breakdown)
    .map(([property, value]) => (value ? propertyValueLabel(property, value) : emptyValueLabel(property)))
    .join(' / ')
}

// Names for trends series, for everything that displays them alike: chart tooltip and legend, table
// headers, the summary grid. One source, so they can't disagree about what a series is called.
//
// The "event · value" prefix only earns its place when the chart holds more than one event, or an
// all-events row has a series for each kind. With a single event (every Overview tile, and most insights) the
// chart already says which event it is, and the prefix only repeats it on every row: "click · Linux",
// "click · macOS", "click · Android". A second event of one kind reads "click (2)", counted in `kinds`, the spec's
// event kinds, so it keeps its number when the first sends no series.
export const trendSeriesNames = (
  trendSeries: readonly TrendSeries[],
  kinds: readonly string[] = [],
  nameOf = nameUnlisted,
) => {
  const kindNames = disambiguateLabels(kinds.map(kind => nameOf(kind) || t`Any event`))
  const eventKey = (series: TrendSeries) => `${series.eventIndex}:${series.eventKind}`
  const events = new Map<string, string>()
  trendSeries.forEach((series, index) => {
    const key = eventKey(series)
    if (events.has(key)) return
    const at = seriesEventIndex(series, kinds)
    const named = kinds[at] === series.eventKind
    events.set(key, named ? kindNames[at] : nameOf(series.eventKind) || seriesName(index + 1))
  })
  const labels = disambiguateLabels([...events.values()])
  const eventLabel = new Map([...events.keys()].map((key, index) => [key, labels[index]]))
  const showEvent = events.size > 1
  return trendSeries.map(series => {
    const event = eventLabel.get(eventKey(series)) ?? ''
    if (!hasBreakdown(series.breakdown)) return event
    const value = breakdownLabel(series.breakdown, '')
    if (showEvent) return `${event} · ${value}`
    return value
  })
}

// Events that share a kind can't be told apart by it, and any event has none, so like breakdown values they are coloured
// by position: their index among the events sent.
const goesByPlace = (kinds: readonly string[], kind: string) =>
  kinds.filter(other => other === kind).length > (kind ? 1 : 0)

// Splits are coloured by index (see getIndexedColor), except the $others overflow; an unsplit series
// keeps its event's colour unless it has none of its own. `kinds`: the spec's event kinds, in order.
export const trendSeriesColor = (series: TrendSeries, index: number, kinds: readonly string[] = []): SeriesColor => {
  if (isOthersBreakdown(series.breakdown)) return OTHERS_SERIES_COLOR
  if (hasBreakdown(series.breakdown)) return getIndexedColor(index)
  if (goesByPlace(kinds, series.eventKind)) return getIndexedColor(seriesEventIndex(series, kinds))
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- picks its colour, the same in every language
  return getSeriesColor(series.eventKind || `Series ${index + 1}`, index)
}

// Event row markers in their series' colours. `sent` are the rows the query sends; only a trends chart draws two
// events of one kind apart, and only one of sessions has a line for a row without an event.
export const eventRowColors = (
  entries: readonly { kind: string }[],
  sent: readonly { kind: string }[],
  insightType: InsightType,
) => {
  const kinds = sent.map(entry => entry.kind)
  return entries.map((entry, index) => {
    const at = sent.indexOf(entry)
    if (insightType === InsightType.TRENDS && at !== -1 && goesByPlace(kinds, entry.kind)) return getIndexedColor(at)
    // oxlint-disable-next-line pug/no-bare-text -- picks its colour, the same in every language
    const unnamed = insightType === InsightType.SESSION_STATS ? ANY_SESSION_KIND : `step ${index + 1}`
    return getSeriesColor(entry.kind || unnamed, index)
  })
}

// An insight has no user-given name the way a dashboard tile does, so name it by what it plots.
export const shareCardTitle = ({
  insightType,
  eventKinds,
  topK,
  sessionMetric,
  oncePer,
}: {
  insightType: InsightType
  eventKinds: string[]
  topK: Pick<TopKState, 'dimension' | 'property'>
  // What a chart of sessions says of them.
  sessionMetric?: SessionMetric
  // The property that a funnel counts once per.
  oncePer?: string
}) => {
  const measure = sessionMetric ? sessionMeasureName(sessionMetric) : undefined
  const typeLabel = measure ?? insightName(insightType)
  // Top-k's subject is its dimension, not the optional scope event.
  if (insightType === InsightType.TOP_K) {
    if (topK.dimension === TopKQuery_Dimension.USER) return t`Top users`
    if (topK.dimension !== TopKQuery_Dimension.PROPERTY) return t`Top events`
    const { property } = topK
    return property ? t`Top ${property}` : typeLabel
  }
  const events = [...new Set(eventKinds)].flatMap(kind => {
    if (kind) return [kind]
    return takesAnyEvent(insightType) ? [t`Any event`] : []
  })
  if (events.length === 0) return typeLabel
  const title = `${typeLabel} · ${events.join(nameComma())}`
  return oncePer ? `${title} · ${t`once per ${ph({ property: oncePer })}`}` : title
}

const RESULT_CASE_BY_TYPE: Partial<Record<InsightType, string>> = {
  [InsightType.TRENDS]: 'trends',
  [InsightType.WEEKDAY_HOUR]: 'weekdayHour',
  [InsightType.SESSION_STATS]: 'trends',
  [InsightType.FUNNEL]: 'funnel',
  [InsightType.RETENTION]: 'retention',
  [InsightType.NEW_AND_LOST]: 'newAndLost',
  [InsightType.HOW_OFTEN]: 'howOften',
  [InsightType.USER_FLOW]: 'userFlow',
  [InsightType.TOP_K]: 'topK',
  // A row for each country.
  [InsightType.MAP]: 'topK',
}

// Whether an answer is of a kind that this app is too old to draw.
export const isUnknownCase = (resultCase: string | undefined) =>
  !!resultCase && !Object.values(RESULT_CASE_BY_TYPE).includes(resultCase)

// The query hook holds the previous result across a requery, so a card captured then would carry a
// title and date range describing data its image doesn't show. Matching the case to the type
// excludes a type switch; the keys also catch a same-type requery, where the case still matches and
// `loading` is a render behind (it flips in an effect).
export const canShareInsight = ({
  insightType,
  resultCase,
  drawnCount,
  loading,
  error,
  queryKey,
  resultKey,
}: {
  insightType: InsightType
  resultCase?: string
  drawnCount: number
  loading: boolean
  error: string | null
  queryKey: string
  resultKey?: string
}) => {
  if (loading || error || resultKey !== queryKey) return false
  return drawnCount > 0 && resultCase === RESULT_CASE_BY_TYPE[insightType]
}

// Numbers the lines that share a name, "click" and "click (2)", past any number that another line is really called by.
export const disambiguateLabels = (labels: readonly string[]) => {
  const names = new Set(labels)
  const seen = new Map<string, number>()
  return labels.map(label => {
    let count = (seen.get(label) ?? 0) + 1
    while (count > 1 && names.has(`${label} (${count})`)) count++
    seen.set(label, count)
    return count > 1 ? `${label} (${count})` : label
  })
}

const MAX_GAP_FILL = 4096 // backstop against a non-advancing stepper
const BUCKET_REACHED_MS = 1000 // a filler within this of the next real bucket IS it

const bucketStart = (ms: number, granularity: Granularity, timeZone: string, weekStart?: Date) =>
  floorToZoneBucket(new Date(ms), granularity, timeZone, weekStart).getTime()

// A gap stops at the bucket its next one floors to: before bucketExpr's DateTime cast, a week east of the server
// came back at the server's midnight. Only fillers come from the stepper, so its drift can't move a real bar.
export const fillBucketGrid = (instants: number[], granularity: Granularity, timeZone: string, end: number) => {
  const grid = [instants[0]]
  const fillBefore = (limit: number) => {
    let next = nextZoneBucket(new Date(grid[grid.length - 1]), granularity, timeZone)?.getTime()
    for (let n = 0; next != null && next < limit && n < MAX_GAP_FILL; n++) {
      grid.push(next)
      next = nextZoneBucket(new Date(next), granularity, timeZone)?.getTime()
    }
  }
  for (const target of instants.slice(1)) {
    fillBefore(bucketStart(target, granularity, timeZone) - BUCKET_REACHED_MS)
    grid.push(target)
  }
  fillBefore(end)
  return grid
}

// Answers leave out empty buckets, and the vendored chart sizes bars by row count but places them by time, so a gapped
// axis overlaps them: rebuild a continuous grid from the starts of those that have a point, out to the queried range
// (up to now) when given one.
export const bucketStarts = (
  points: Iterable<number>,
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
) => {
  const instants = [...new Set(points)].sort((a, b) => a - b)
  if (instants.length === 0) return []

  let end = Number.NEGATIVE_INFINITY
  if (range && nextZoneBucket(range.from, granularity, timeZone)) {
    // Weeks by the weekday of the answer's own: a server older than the app starts them on Sunday.
    const answered = new Date(instants[0])
    const first = bucketStart(range.from.getTime(), granularity, timeZone, answered)
    if (first < bucketStart(instants[0], granularity, timeZone, answered) - BUCKET_REACHED_MS) instants.unshift(first)
    // A custom range runs to the end of its last day, which may not have happened yet.
    end = Math.min(range.to.getTime(), Date.now())
  }
  return fillBucketGrid(instants, granularity, timeZone, end)
}

// `empty` is what a series reads in a bucket it has no point for.
export const buildChartData = (
  trendSeries: readonly TrendSeries[],
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
  empty: (index: number) => number = () => 0,
): ChartPoint[] => {
  if (trendSeries.length === 0) return []

  const valuesByInstant = trendSeries.map(series => {
    const byInstant = new Map<number, number>()
    for (const point of series.points) {
      const date = tsToDate(point.time)
      if (date) byInstant.set(date.getTime(), Number(point.value) || 0)
    }
    return byInstant
  })

  const instants = valuesByInstant.flatMap(byInstant => [...byInstant.keys()])
  return bucketStarts(instants, granularity, timeZone, range).map(ms => ({
    date: new Date(ms),
    values: valuesByInstant.map((byInstant, index) => byInstant.get(ms) ?? empty(index)),
  }))
}

// Lay a comparison window's points over the current one's buckets, so both shapes read against one
// x-axis. The windows are separate queries and their bucket counts can differ (a 30-day month
// against a 31-day one), so a shorter series is resampled to full width rather than stopping short:
// the vendored line can't skip a point, and a tail left unfilled is zeroed downstream and reads as
// a real collapse. Nearest-neighbour: values repeat when widening, drop when narrowing.
export const alignComparisonValues = (values: readonly number[], bucketCount: number) => {
  if (values.length === 0 || bucketCount <= 0) return []
  const scale = bucketCount > 1 ? (values.length - 1) / (bucketCount - 1) : 0
  return Array.from({ length: bucketCount }, (_, i) => values[Math.round(i * scale)] ?? 0)
}

// What is usual for each hour, laid over the chart's buckets by their start. Undefined when no two buckets side by side
// have a range: a band one bucket wide has no width.
export const bandOver = (
  rows: readonly { date: Date }[],
  hours: ReadonlyMap<number, BandRange>,
): ChartBand['ranges'] | undefined => {
  const ranges = rows.map(row => hours.get(row.date.getTime()))
  return ranges.some((range, i) => i > 0 && range && ranges[i - 1]) ? ranges : undefined
}
