import { create, type JsonValue } from '@bufbuild/protobuf'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { autoGranularity, clampRange, MAX_SUPPORTED_RANGE_MS, rangeDurationMs } from '@/lib/granularity'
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

// The visitors that the Overview counts, over the last 30 days. Without the cookieless ones, who are never listed as
// people. Null while the project's events aren't known yet.
const visitorsHref = (
  filters: readonly ActiveFilter[],
  projectEvents: readonly EventNameMeta[] | null,
  includeBots: boolean,
) => {
  if (!projectEvents) return null
  const kind = mainEvent(projectEvents)
  if (!kind) return undefined
  const visitors = { kind, filters: [], aggregation: AggregationType.UNIQUE_USERS }
  return trendsHref([visitors], filters, defaultRange(), { includeBots, includeCookieless: false })
}

const mostListed = (listed: readonly { kind: string }[]) => {
  const counts = new Map<string, number>()
  for (const { kind } of listed) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0]
}

/**
 * The insights page counting what a list of events shows: the events it was asked for, with the same filters, dates and
 * bots. None for a list over all time, or over more than any chart covers.
 *
 * A chart needs an event. Where none is chosen it's the project's main one, or the one listed most (`listed` is what
 * has loaded) where there is no main one or the filters leave none of it. Null while the project's events aren't known
 * yet.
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
  listed: readonly { kind: string }[]
}) => {
  const window = refreshTimeRange(range)
  if (!window || rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS) return undefined

  const chosen = entries.filter(({ kind }) => kind)
  if (chosen.length > 0) return countsHref(chosen, propFilters, window, includeBots)

  if (!projectEvents) return null
  const main = mainEvent(projectEvents)
  const isInList = propFilters.length === 0 || listed.some(({ kind }) => kind === main)
  const kind = (main && isInList ? main : mostListed(listed)) ?? main
  return kind ? countsHref([{ kind, filters: [] }], propFilters, window, includeBots) : undefined
}

type ListedEvent = Pick<ActivityEvent, 'kind' | 'occurTime' | 'autoProperties' | 'customProperties'>
type Page = { range: TimeRange | undefined; includeBots: boolean }

// The dates of the page that lists an event, or the last 30 days on one without dates. They start at the event itself
// where that is earlier, so that the event is always in them.
const datesWith = ({ occurTime }: ListedEvent, range: TimeRange | undefined) => {
  const { from, to } = refreshTimeRange(range) ?? defaultRange()
  const at = tsToDate(occurTime)
  const window = { from: at && at < from ? at : from, to }
  return clampRange(window) ?? window
}

/**
 * The insights page counting one listed event for everybody: a page view by its page, a click by its button. None of
 * the page's filters come along.
 */
export const eventChartHref = (event: ListedEvent, { range, includeBots }: Page) => {
  const { kind, filters } = listedEvent(event)
  return countsHref([{ kind, filters: filters.map(fromProtoFilter) }], [], datesWith(event, range), includeBots)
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
 * last 30 days. None where a chart would leave some of the list out. Null while the project's events aren't known yet.
 */
export const peopleChartHref = ({
  propFilters,
  includeBots,
  projectEvents,
}: {
  propFilters: readonly ActiveFilter[]
  includeBots: boolean
  projectEvents: readonly EventNameMeta[] | null
}) => {
  const isProfiles = ({ source, operator }: ActiveFilter) =>
    source === PropertySource.PROFILE && FITS_WITHOUT_PROFILE.has(operator)
  return propFilters.some(isProfiles) ? undefined : visitorsHref(propFilters, projectEvents, includeBots)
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
  if (!text || !PROPERTY_NAME.test(key) || namesOnePerson(key)) return undefined
  const same = createFilter(key, PropertySource.PROFILE, FilterOperator.EQUALS, text)
  return visitorsHref([same], projectEvents, false)
}
