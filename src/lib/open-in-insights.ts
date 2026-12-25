import { create } from '@bufbuild/protobuf'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { autoGranularity, clampRange, MAX_SUPPORTED_RANGE_MS, rangeDurationMs } from '@/lib/granularity'
import { chartHref } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { pickBindings } from '@/pages/routegen/overview/tile-bindings'
import { filterGroupFields } from '@/pages/routegen/overview/traffic-filters'
import { resolveNavEvent } from '@/pages/routegen/overview/traffic-queries'

type Counted = Pick<EventFilterEntry, 'kind' | 'filters'>

// How often each event happened, which is what a list of events shows. Cookieless visitors' events are in it too.
const countsHref = (
  events: readonly Counted[],
  filters: readonly ActiveFilter[],
  range: TimeRange,
  includeBots: boolean,
) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: events.map(event => ({
      event: { kind: event.kind, filters: toProtoFilters(event.filters) },
      aggregation: AggregationType.TOTAL,
    })),
    ...filterGroupFields(filters),
    includeCookieless: true,
    includeBots,
  })
  return chartHref(spec, range, autoGranularity(range))
}

// The event that the Overview counts visitors by, or its main one in a project that sends no page views and no
// screens. Never crawler requests: a list has those only once it shows bots.
const mainEvent = (events: readonly EventNameMeta[]) =>
  resolveNavEvent(events)?.name ?? pickBindings(events.filter(({ name }) => name !== CRAWLER_REQUEST_EVENT))?.primary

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

/**
 * The insights page counting one listed event for everybody, over the page's dates: none of the page's filters come
 * along. On a page without dates it's the last 30 days. The chart starts at the event itself where that is earlier, so
 * that the event is always in it.
 */
export const eventChartHref = (
  { kind, occurTime }: Pick<ActivityEvent, 'kind' | 'occurTime'>,
  { range, includeBots }: { range: TimeRange | undefined; includeBots: boolean },
) => {
  const { from, to } = refreshTimeRange(range) ?? defaultRange()
  const at = tsToDate(occurTime)
  const window = { from: at && at < from ? at : from, to }
  return countsHref([{ kind, filters: [] }], [], clampRange(window) ?? window, includeBots)
}
