import { create } from '@bufbuild/protobuf'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { botOf } from '@/lib/auto-properties'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { autoGranularity, MAX_SUPPORTED_RANGE_MS, rangeDurationMs } from '@/lib/granularity'
import { chartHref } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { pickBindings } from '@/pages/routegen/overview/tile-bindings'
import { filterGroupFields } from '@/pages/routegen/overview/traffic-filters'
import { resolveNavEvent } from '@/pages/routegen/overview/traffic-queries'

type Counted = Pick<EventFilterEntry, 'kind' | 'filters'>

// To the exact time, as the lists ask. The address keeps the times it was made with, so whatever a rounded end left out
// would never be in the chart.
const upToNow = (range: TimeRange) => refreshTimeRange(range, { exactEnd: true }) ?? range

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

/**
 * The insights page counting one listed event for everybody, over the page's dates: none of the page's filters come
 * along. On a page without dates it's the last 30 days. The event itself is always in it, so the chart reaches back to
 * an earlier one, and shows bots for a bot's. None where that is more than any chart covers.
 */
export const eventChartHref = (
  { kind, occurTime, autoProperties }: Pick<ActivityEvent, 'kind' | 'occurTime' | 'autoProperties'>,
  { range, includeBots }: { range: TimeRange | undefined; includeBots: boolean },
) => {
  const { from, to } = upToNow(range ?? defaultRange())
  const at = tsToDate(occurTime)
  const window = {
    from: at && at < from ? at : from,
    // The clock of a device can run ahead. What happens at the end itself isn't counted.
    to: at && at >= to ? new Date(at.getTime() + 1) : to,
  }
  if (rangeDurationMs(window) > MAX_SUPPORTED_RANGE_MS) return undefined
  return countsHref([{ kind, filters: [] }], [], window, includeBots || botOf(autoProperties))
}
