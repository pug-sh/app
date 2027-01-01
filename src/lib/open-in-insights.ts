import { clone, create, type JsonValue } from '@bufbuild/protobuf'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import {
  AggregationType,
  type Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { picksVisits } from '@/components/event-filters/visit-filters'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { botOf } from '@/lib/auto-properties'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import type { FunnelPeople } from '@/lib/funnel-people'
import { alignRangeStart, autoGranularity, MAX_SUPPORTED_RANGE_MS, rangeDurationMs } from '@/lib/granularity'
import { namesOnePerson } from '@/lib/identity-traits'
import { chartHref, listTarget, takesEither } from '@/lib/insights-link'
import { listedEvent, saysWhich } from '@/lib/listed-event'
import { PROPERTY_NAME } from '@/lib/query-limits'
import type { Saved } from '@/lib/saved-events'
import { tsToDate } from '@/lib/timestamp'
import { parseSpecPropFilters } from '@/pages/routegen/dashboards/query'
import { isIncompleteNumericAggregation, percentileOf } from '@/pages/routegen/insights/constants'
import { pickBindings } from '@/pages/routegen/overview/tile-bindings'
import { filterGroupFields } from '@/pages/routegen/overview/traffic-filters'
import { resolveNavEvent } from '@/pages/routegen/overview/traffic-queries'

const { UNIQUE_USERS } = AggregationType

type Counted = Pick<EventFilterEntry, 'kind' | 'filters' | 'aggregation' | 'aggregationProperty' | 'percentile'>

const trendsHref = (
  events: readonly Counted[],
  filters: readonly ActiveFilter[],
  range: TimeRange,
  include: { includeBots: boolean; includeCookieless: boolean },
  granularity = autoGranularity(range),
) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: events.map(({ kind, filters, aggregation, aggregationProperty, percentile }) => ({
      event: { kind, filters: toProtoFilters(filters) },
      aggregation,
      aggregationProperty,
      percentile: percentileOf(aggregation, percentile),
      combineKinds: !kind,
    })),
    ...filterGroupFields(filters),
    ...include,
  })
  return chartHref(spec, range, granularity)
}

// To the exact time, as the lists ask. The address keeps the times it was made with, so whatever a rounded end left out
// would never be in the chart.
const upToNow = (range: TimeRange) => refreshTimeRange(range, { exactEnd: true }) ?? range

// The time that a chart over these dates counts. Its first bar is a whole hour, day, week or month in the project's
// zone, so it can start earlier. The bars' size goes by the dates as they are, since from the earlier start they can be
// too long for bars by day.
const inWholeBars = (range: TimeRange, timeZone: string) => {
  const granularity = autoGranularity(range)
  return { range: { from: alignRangeStart(range, granularity, timeZone), to: range.to }, granularity }
}

// How often each event happened, which is what a list of events shows. Cookieless visitors' events are in it too.
const countsHref = (
  events: readonly Pick<EventFilterEntry, 'kind' | 'filters'>[],
  filters: readonly ActiveFilter[],
  range: TimeRange,
  includeBots: boolean,
) => {
  const counted = events.map(({ kind, filters }) => ({ kind, filters, aggregation: AggregationType.TOTAL }))
  return trendsHref(counted, filters, range, { includeBots, includeCookieless: true })
}

// What people did, by one measure. Without the cookieless visitors, who are never listed as people.
const peopleHref = (
  event: Counted,
  filters: readonly ActiveFilter[],
  range: TimeRange,
  includeBots: boolean,
  granularity?: Granularity,
) => trendsHref([event], filters, range, { includeBots, includeCookieless: false }, granularity)

// The event that the Overview counts visitors by, or its main one in a project that sends no page views and no
// screens. Never crawler requests: a list has those only once it shows bots.
const mainEvent = (events: readonly EventNameMeta[]) =>
  resolveNavEvent(events)?.name ?? pickBindings(events.filter(({ name }) => name !== CRAWLER_REQUEST_EVENT))?.primary

// The visitors that the Overview counts, over the last 30 days: no bots, though Insights adds them by itself where a
// filter fits nobody else. Null while the project's events aren't known yet.
const visitorsHref = (filters: readonly ActiveFilter[], projectEvents: readonly EventNameMeta[] | null) => {
  if (!projectEvents) return null
  const kind = mainEvent(projectEvents)
  if (!kind) return undefined
  return peopleHref({ kind, filters: [], aggregation: UNIQUE_USERS }, filters, upToNow(defaultRange()), false)
}

const mostListed = (listed: readonly { kind: string }[]) => {
  const counts = new Map<string, number>()
  for (const { kind } of listed) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0]
}

/**
 * The insights page counting what a list of events shows: the events it was asked for, with the same filters and dates.
 * Every chart starts on a whole hour, day, week or month, so it can count a little more than a list that starts in
 * between. None for a list over all time, or over more than any chart covers.
 *
 * `includeBots` is what the person chose. A sort doesn't come along, and nor do the bots that only it asked for.
 *
 * Where no event is chosen it's the project's main one, or the one listed most (`listed` is what has loaded) where
 * there is no main one or the filters leave none of it. Null while that isn't known yet: both `projectEvents` and
 * `listed` are null until they are answered.
 */
export const eventListChartHref = ({
  entries,
  propFilters,
  range,
  includeBots,
  projectEvents,
  listed,
}: {
  entries: readonly EventFilterEntry[]
  propFilters: readonly ActiveFilter[]
  range: TimeRange | undefined
  includeBots: boolean
  projectEvents: readonly EventNameMeta[] | null
  listed: readonly { kind: string }[] | null
}) => {
  const window = range && upToNow(range)
  if (!window || rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS) return undefined

  const chosen = entries.filter(({ kind }) => kind)
  if (chosen.length > 0) return countsHref(chosen, propFilters, window, includeBots)

  if (!projectEvents) return null
  let kind = mainEvent(projectEvents)
  if (!kind || propFilters.length > 0) {
    if (!listed) return null
    if (!listed.some(event => event.kind === kind)) kind = mostListed(listed) ?? kind
  }
  return kind ? countsHref([{ kind, filters: [] }], propFilters, window, includeBots) : undefined
}

type ListedEvent = Pick<ActivityEvent, 'kind' | 'occurTime' | 'autoProperties' | 'customProperties'>
// A page's dates and its bots switch, for a page that has them.
type Page = { range: TimeRange | undefined; includeBots?: boolean }

// The dates of the page that lists an event, or the last 30 days on one without dates. The event itself is always in
// them, so they reach back to an earlier one. None where that is more than any chart covers.
const datesWith = ({ occurTime }: ListedEvent, range: TimeRange | undefined) => {
  const { from, to } = upToNow(range ?? defaultRange())
  const at = tsToDate(occurTime)
  const window = {
    from: at && at < from ? at : from,
    // The clock of a device can run ahead. What happens at the end itself isn't counted.
    to: at && at >= to ? new Date(at.getTime() + 1) : to,
  }
  return rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS ? undefined : window
}

// What each link of an opened event asks about: the event as what somebody did, a page view by its page and a click by
// its button, for everybody. None of the page's filters come along. A bot's event shows bots, or it would be missing.
// Nothing for one on a page without a bots switch, where nobody chose to count bots. `showBots` is undefined there.
const askedAbout = (event: ListedEvent, { range, includeBots }: Page) => {
  const isBots = botOf(event.autoProperties)
  const window = datesWith(event, range)
  if (!window || (isBots && includeBots === undefined)) return undefined
  const { kind, filters } = listedEvent(event)
  const entry = createEntry(kind, { filters: filters.map(fromProtoFilter) })
  return { entry, window, showBots: isBots || includeBots }
}

/** The insights page counting one listed event for everybody. */
export const eventChartHref = (event: ListedEvent, page: Page) => {
  const asked = askedAbout(event, page)
  return asked && countsHref([asked.entry], [], asked.window, asked.showBots ?? false)
}

/**
 * Profiles, with everybody who did what a listed event's chart counts, from the start of its first bar. None for
 * crawlers, who aren't people, and none for a page view, a click or a screen view that doesn't say which one it was:
 * that would list everybody who viewed or clicked anything. A page without a bots switch leaves the one on Profiles as
 * it is.
 */
export const whoDidLink = (event: ListedEvent, { timeZone, ...page }: Page & { timeZone: string }) => {
  if (event.kind === CRAWLER_REQUEST_EVENT || !saysWhich(event)) return undefined
  const asked = askedAbout(event, page)
  if (!asked) return undefined
  const { range } = inWholeBars(asked.window, timeZone)
  return listTarget('/profiles', { eventFilters: [asked.entry], propFilters: [], timeRange: range }, asked.showBots)
}

/**
 * The insights page counting the people in a list, with its filters. A list about an event (`entry`) opens that event's
 * chart, over the list's dates from the start of its first bar, with the measure it came with and with bots where the
 * list shows them. Any other opens the visitors that the Overview counts, over the last 30 days and so without bots,
 * and is null while the project's events aren't known yet.
 */
export const peopleChartHref = ({
  entry,
  range,
  timeZone,
  propFilters,
  includeBots,
  projectEvents,
}: {
  entry: EventFilterEntry | undefined
  range: TimeRange
  timeZone: string
  propFilters: readonly ActiveFilter[]
  includeBots: boolean
  projectEvents: readonly EventNameMeta[] | null
}) => {
  if (!entry) return visitorsHref(propFilters, projectEvents)

  const window = upToNow(range)
  if (rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS) return undefined
  const { aggregation = UNIQUE_USERS, aggregationProperty } = entry
  const isIncomplete = isIncompleteNumericAggregation(aggregation, aggregationProperty)
  const event = {
    ...entry,
    filters: entry.filters.filter(filter => !picksVisits(filter)),
    aggregation: isIncomplete ? UNIQUE_USERS : aggregation,
  }
  // An event can't be asked for the visit it was in, and the whole chart can.
  const filters = [...propFilters, ...entry.filters.filter(picksVisits)]
  const charted = inWholeBars(window, timeZone)
  return peopleHref(event, filters, charted.range, includeBots, charted.granularity)
}

/**
 * The insights page with the chart that a list's people are from, over the list's own dates, to the second. The filters
 * on top of the list join the chart's own.
 */
export const listedChartHref = (
  { spec }: Pick<FunnelPeople, 'spec'>,
  { range, propFilters, saved }: { range: TimeRange; propFilters: readonly ActiveFilter[]; saved?: Saved },
) => {
  const window = upToNow(range)
  // In one group with the list's filters, what matches either of two would come to need both.
  if (takesEither(spec) || rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS) return undefined
  const own = clone(InsightQuerySpecSchema, spec)
  own.filterGroups = create(
    InsightQuerySpecSchema,
    filterGroupFields([...parseSpecPropFilters(spec), ...propFilters]),
  ).filterGroups
  return chartHref(own, window, autoGranularity(window), { exactStart: true, saved })
}

/**
 * The insights page counting the visitors with the same value as a person in one of their properties, over the last 30
 * days. None where that is the person alone, or where no filter can ask for it. Null while the project's events aren't
 * known yet.
 */
export const traitChartHref = (
  { key, value }: { key: string; value: JsonValue },
  projectEvents: readonly EventNameMeta[] | null,
) => {
  // The server compares it as text. Null is an object here too.
  const text = typeof value === 'object' ? '' : String(value)
  if (!text || !PROPERTY_NAME.test(key) || namesOnePerson(key, text)) return undefined
  const same = createFilter(key, PropertySource.PROFILE, FilterOperator.EQUALS, text)
  return visitorsHref([same], projectEvents)
}
