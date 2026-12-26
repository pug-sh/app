import { create, type JsonValue } from '@bufbuild/protobuf'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { botOf } from '@/lib/auto-properties'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { autoGranularity, MAX_SUPPORTED_RANGE_MS, rangeDurationMs } from '@/lib/granularity'
import { namesOnePerson } from '@/lib/identity-traits'
import { chartHref } from '@/lib/insights-link'
import { listedEvent } from '@/lib/listed-event'
import { PROPERTY_NAME } from '@/lib/query-limits'
import { tsToDate } from '@/lib/timestamp'
import { pickBindings } from '@/pages/routegen/overview/tile-bindings'
import { filterGroupFields } from '@/pages/routegen/overview/traffic-filters'
import { resolveNavEvent } from '@/pages/routegen/overview/traffic-queries'

type Counted = Pick<EventFilterEntry, 'kind' | 'filters' | 'aggregation'>

const trendsHref = (
  events: readonly Counted[],
  filters: readonly ActiveFilter[],
  range: TimeRange,
  include: { includeBots: boolean; includeCookieless: boolean },
) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: events.map(({ kind, filters, aggregation }) => ({
      event: { kind, filters: toProtoFilters(filters) },
      aggregation,
    })),
    ...filterGroupFields(filters),
    ...include,
  })
  return chartHref(spec, range, autoGranularity(range))
}

// To the exact time, as the lists ask. The address keeps the times it was made with, so whatever a rounded end left out
// would never be in the chart.
const upToNow = (range: TimeRange) => refreshTimeRange(range, { exactEnd: true }) ?? range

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

// The event that the Overview counts visitors by, or its main one in a project that sends no page views and no
// screens. Never crawler requests: a list has those only once it shows bots.
const mainEvent = (events: readonly EventNameMeta[]) =>
  resolveNavEvent(events)?.name ?? pickBindings(events.filter(({ name }) => name !== CRAWLER_REQUEST_EVENT))?.primary

// The visitors that the Overview counts, over the last 30 days: no bots, though Insights adds them by itself where a
// filter fits nobody else, and no cookieless visitors, who are never listed as people. Null while the project's events
// aren't known yet.
const visitorsHref = (filters: readonly ActiveFilter[], projectEvents: readonly EventNameMeta[] | null) => {
  if (!projectEvents) return null
  const kind = mainEvent(projectEvents)
  if (!kind) return undefined
  const visitors = { kind, filters: [], aggregation: AggregationType.UNIQUE_USERS }
  return trendsHref([visitors], filters, upToNow(defaultRange()), { includeBots: false, includeCookieless: false })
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
 * A chart needs an event. Where none is chosen it's the project's main one, or the one listed most (`listed` is what
 * has loaded) where there is no main one or the filters leave none of it. Null while that isn't known yet: both
 * `projectEvents` and `listed` are null until they are answered.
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

/**
 * The insights page counting one listed event for everybody: a page view by its page, a click by its button. None of
 * the page's filters come along. A bot's event shows bots, or it wouldn't be in its own chart. None for one on a page
 * without a bots switch, where nobody chose to count bots.
 */
export const eventChartHref = (event: ListedEvent, { range, includeBots }: Page) => {
  const isBots = botOf(event.autoProperties)
  const window = datesWith(event, range)
  if (!window || (isBots && includeBots === undefined)) return undefined
  const { kind, filters } = listedEvent(event)
  return countsHref([{ kind, filters: filters.map(fromProtoFilter) }], [], window, includeBots || isBots)
}

// Asked of a person's property, these fit whoever has no profile too. Profiles lists those people, and a chart leaves
// them out.
const FITS_WITHOUT_PROFILE = new Set([
  FilterOperator.NOT_EQUALS,
  FilterOperator.NOT_CONTAINS,
  FilterOperator.NOT_IN,
  FilterOperator.IS_NOT_SET,
])

/**
 * The insights page counting the people in a list, with its filters: the visitors that the Overview counts, over the
 * last 30 days, so without bots. None where a filter fits people that a chart leaves out. Null while the project's
 * events aren't known yet.
 */
export const peopleChartHref = ({
  propFilters,
  projectEvents,
}: {
  propFilters: readonly ActiveFilter[]
  projectEvents: readonly EventNameMeta[] | null
}) => {
  const isProfiles = ({ source, operator }: ActiveFilter) =>
    source === PropertySource.PROFILE && FITS_WITHOUT_PROFILE.has(operator)
  return propFilters.some(isProfiles) ? undefined : visitorsHref(propFilters, projectEvents)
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
