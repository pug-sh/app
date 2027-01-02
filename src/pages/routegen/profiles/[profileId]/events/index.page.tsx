import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { atom, useAtomValue, useSetAtom } from 'jotai'
import { unwrap } from 'jotai/utils'
import { Activity, Loader2, RefreshCw } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { DomainFavicon } from '@/components/domain-favicon'
import { EventFilterBar, FilterBuilder, FilterChip } from '@/components/event-filters'
import { toProtoEventFilters, toProtoFilters } from '@/components/event-filters/filter-proto'
import HoverSwap from '@/components/hover-swap'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { PlatformLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { useEventFilters } from '@/hooks/use-event-filters'
import { readFilterQueryParams, writeFilterQueryParams } from '@/hooks/use-filter-query-params'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow, useRelativeTime } from '@/hooks/use-relative-time'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { botOf, deviceModelOf, platformOf, referrerDomain } from '@/lib/auto-properties'
import { refreshTimeRange } from '@/lib/date-presets'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { useRouteParams } from '@/lib/route-params'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'
import { structGet } from '@/lib/struct'
import { formatClock, formatDateTime, formatDay, toProtoTimeRange, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { fetchFilterSchemaAtom, filterSchemaAtom, filterSchemaErrorAtom } from '../../../events/filter-schema.atoms'
import { AssistantName, isAssistantCall } from '../_assistant'
import { type Assistants, assistantSessionsFamilyAtom, NO_ASSISTANTS } from '../_data'

// Session Lanes

type SessionLane = {
  sessionId: string
  firstIdx: number
  lastIdx: number
  column: number
  browser?: string
  os?: string
  device?: string
  platform?: string
  referrer?: string
  bot?: boolean
  assistant?: { name: string }
  // All that is loaded of it was an assistant's doing, so the server may have a name for it.
  onlyCalls: boolean
  labelIdx: number
}

const LANE_W = 80

/**
 * Assigns each session to a lane (column) so overlapping sessions don't share a column. Greedy first-fit. A passive
 * event counts in no session, so it has no lane and makes none longer.
 */
export function computeSessionLanes(events: ActivityEvent[], assistants = NO_ASSISTANTS): SessionLane[] {
  const ranges = new Map<string, { first: number; last: number; events: ActivityEvent[] }>()
  events.forEach((e, i) => {
    if (!e.sessionId || e.passive) return
    const r = ranges.get(e.sessionId)
    if (r) {
      r.last = i
      r.events.push(e)
    } else {
      ranges.set(e.sessionId, { first: i, last: i, events: [e] })
    }
  })

  const lanes: SessionLane[] = []
  for (const [sid, range] of ranges) {
    let col = 0
    while (lanes.some(l => l.column === col && range.first <= l.lastIdx && range.last >= l.firstIdx)) {
      col++
    }
    const auto = events[range.first].autoProperties
    const browser = structGet(auto, '$browser')
    const os = structGet(auto, '$os')
    const device = deviceModelOf(auto)
    const platform = platformOf(auto)
    // Feed is newest-first, so a lane's entry is its highest index: the oldest event loaded for it.
    const referrer = referrerDomain(events[range.last].autoProperties)
    lanes.push({
      sessionId: sid,
      firstIdx: range.first,
      lastIdx: range.last,
      column: col,
      browser,
      os,
      device,
      platform,
      referrer,
      bot: botOf(auto),
      assistant: assistants.get(sid),
      onlyCalls: range.events.every(isAssistantCall),
      labelIdx: Math.floor((range.first + range.last) / 2),
    })
  }

  // A label is wider than its lane and taller than a row, so two within a row of each other overlap.
  // Shortest lanes place first: they have the fewest rows to choose from.
  const claimed = new Set<number>()
  const clearance = (row: number) => Math.min(2, ...[...claimed].map(c => Math.abs(c - row)))
  for (const lane of [...lanes].sort((a, b) => a.lastIdx - a.firstIdx - (b.lastIdx - b.firstIdx))) {
    const mid = lane.labelIdx
    const rows = [mid]
    for (let d = 1; d <= lane.lastIdx - lane.firstIdx; d++) rows.push(mid + d, mid - d)
    for (const row of rows) {
      if (row >= lane.firstIdx && row <= lane.lastIdx && clearance(row) > clearance(lane.labelIdx)) {
        lane.labelIdx = row
      }
    }
    claimed.add(lane.labelIdx)
  }

  // Interleaved sessions can leave no row with clearance. Three lines are taller than a row, two
  // are not, so a label with a neighbour next to it gives up the referrer instead of overprinting.
  for (const lane of lanes) {
    if (lanes.some(other => other !== lane && Math.abs(other.labelIdx - lane.labelIdx) <= 1)) {
      lane.referrer = undefined
    }
  }
  return lanes
}

type DayGroupProps = {
  label: string
  events: ActivityEvent[]
  profileId: string
  range: TimeRange | undefined
  now: number
  assistants: Assistants
}

// Load more regroups the whole feed into new arrays, so a day compares its events one by one and redraws only when it
// gained some, when `now` moves on the page's clock, when the server names the assistants, or for other dates, which an
// open event's links are over.
const sameDay = (prev: DayGroupProps, next: DayGroupProps) =>
  prev.label === next.label &&
  prev.profileId === next.profileId &&
  prev.range === next.range &&
  prev.now === next.now &&
  prev.assistants === next.assistants &&
  prev.events.length === next.events.length &&
  prev.events.every((event, i) => event === next.events[i])

const DayGroup = memo(function DayGroup({ label, events, profileId, range, now, assistants }: DayGroupProps) {
  // Its events' badges read the palette App swaps on a theme change, which no prop carries.
  useAtomValue(themeRevisionAtom)
  const lanes = computeSessionLanes(events, assistants)
  const maxCol = lanes.length > 0 ? Math.max(...lanes.map(l => l.column)) + 1 : 0
  const isToday = label === t`Today`

  return (
    <div className="@container mb-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{label}</span>
        <div className="flex-1 h-px bg-border" />
        <span className="text-xs text-muted-foreground">
          {plural(events.length, { one: '# event', other: '# events' })}
        </span>
      </div>
      {events.map((event, i) => {
        const activeLanes = lanes.filter(l => i >= l.firstIdx && i <= l.lastIdx)
        const d = tsToDate(event.occurTime)
        return (
          <div key={event.eventId} className="flex">
            <div className="flex-1 min-w-0">
              <TimelineEventItem
                event={event}
                timeLabel={
                  d
                    ? isToday
                      ? { primary: formatClock(d), secondary: formatClock(d) }
                      : { primary: formatDateTime(d), secondary: formatRelative(d, now) }
                    : null
                }
                place="profile"
                range={range}
              />
            </div>
            {maxCol > 0 && (
              // A label runs past its lane, so the column keeps room for the last one's where the feed is wide
              // enough to spare it. A label longer than its room truncates.
              <div className="relative shrink-0 box-content @xl:pr-20" style={{ width: maxCol * LANE_W }}>
                {activeLanes.map(lane => {
                  const isFirst = i === lane.firstIdx
                  const isLast = i === lane.lastIdx
                  const belongs = event.sessionId === lane.sessionId && !event.passive
                  const isLabelRow = i === lane.labelIdx
                  const x = lane.column * LANE_W
                  const { referrer } = lane
                  const hasPlatform = !lane.assistant && !!(lane.browser || lane.os)
                  return (
                    <div key={lane.sessionId}>
                      {belongs ? (
                        <div
                          className={cn(
                            'absolute w-[3px] bg-muted-foreground/40',
                            isFirst && isLast && 'top-1.5 bottom-1.5 rounded-full',
                            isFirst && !isLast && 'top-1.5 bottom-0 rounded-t-full',
                            !isFirst && isLast && 'top-0 bottom-1.5 rounded-b-full',
                            !isFirst && !isLast && 'top-0 bottom-0',
                          )}
                          style={{ left: x }}
                        />
                      ) : (
                        <div
                          className="absolute border-l border-dashed border-muted-foreground/15 top-0 bottom-0"
                          style={{ left: x + 1 }}
                        />
                      )}
                      {isLabelRow && (
                        <div
                          className="absolute top-1/2 -translate-y-1/2 flex flex-col gap-0.5"
                          style={{ left: x + 10, maxWidth: `calc(100% - ${x + 10}px)` }}
                        >
                          <ProjectLink
                            href={`/profiles/${encodeURIComponent(profileId)}/sessions/${encodeURIComponent(lane.sessionId)}/journey`}
                            translate="no"
                            className="text-xs font-mono text-link hover:underline underline-offset-4 whitespace-nowrap"
                          >
                            {lane.sessionId.slice(0, 8)}
                          </ProjectLink>
                          {lane.assistant && (
                            <AssistantName name={lane.assistant.name} size={12} className="text-xs text-faint" />
                          )}
                          {hasPlatform && (
                            <PlatformLabel
                              browser={lane.browser}
                              os={lane.os}
                              device={lane.device}
                              platform={lane.platform}
                              bot={lane.bot}
                              iconSize={12}
                              className="text-xs text-faint"
                            />
                          )}
                          {/* The name comes with a second answer, and the id stays where it is then. */}
                          {lane.onlyCalls && !lane.assistant && !hasPlatform && <span className="h-4" />}
                          {referrer && (
                            <span
                              className="flex items-center gap-1.5 text-xs text-faint whitespace-nowrap"
                              title={t`Entered from ${referrer}`}
                            >
                              <DomainFavicon domain={referrer} size={12} />
                              <span translate="no" className="truncate">
                                {referrer}
                              </span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}, sameDay)

// Main Component

const noAssistantsAtom = atom(NO_ASSISTANTS)
// The names stay up while they are asked for again.
const whileAsking = (last?: Assistants) => last ?? NO_ASSISTANTS

const UserActivity = () => {
  const { profileId } = useRouteParams<{ profileId: string }>()
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const activityRPC = useAtomValue(activityRPCAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  const fetchSchema = useSetAtom(fetchFilterSchemaAtom)
  const initialFilterState = useMemo(() => readFilterQueryParams(), [])
  useEffect(() => {
    if (initialFilterState.parseWarning) {
      toast.warning(initialFilterState.parseWarning, { id: 'filter-parse-warning' })
    }
  }, []) // Fire on mount; explicit toast id dedupes the StrictMode double-call in dev.

  const eventFilters = useEventFilters(initialFilterState.eventFilters)
  const [timeRange, setTimeRange] = useState<TimeRange | undefined>(undefined)
  const { propFilters, addFilter, updateFilter, removeFilter } = useFilterState(initialFilterState.propFilters)
  const { schema: globalSchema, schemaError: globalSchemaError } = useGlobalFilterSchema({
    baseSchema: schema,
    baseSchemaError: schemaError,
    selectedEventKinds: eventFilters.entries.map(e => e.kind),
  })
  const request = useMemo(
    () => ({
      distinctId: profileId,
      propertyFilters: toProtoFilters(propFilters),
      events: toProtoEventFilters(eventFilters.entries),
      includeBots: true,
    }),
    [profileId, propFilters, eventFilters.entries],
  )
  // A preset by its name, since its window moves with the clock.
  const query = stringifyQueryKey({ projectId: project?.id, range: timeRange?.label ?? timeRange, request })
  const {
    rows: events,
    dates,
    nextToken,
    lastUpdated,
    setAnswer,
  } = useLastAnswer<ActivityEvent>('person-events', query)
  const [loading, setLoading] = useState(true)
  // Carries the failed request's own token: retrying off nextToken appended a page instead of
  // re-running the refresh that failed.
  const [error, setError] = useState<{ message: string; pageToken: string; retryToken: string } | null>(null)
  const lastUpdatedLabel = useRelativeTime(lastUpdated)
  const now = useNow()

  // Hardly anybody has an assistant, so the server is asked only where one did something.
  const hasCalls = useMemo(() => !!events?.some(isAssistantCall), [events])
  const assistantsAtom = assistantSessionsFamilyAtom(profileId ?? '')
  const assistants = useAtomValue(hasCalls ? unwrap(assistantsAtom, whileAsking) : noAssistantsAtom)
  const askAgain = useSetAtom(assistantsAtom)

  // The window the last request was issued with. A fresh load re-resolves it; "Load more" reuses it,
  // so every page of a result set is fetched against the window its cursor was issued from.
  const queryRangeRef = useRef(timeRange)
  const requestRef = useRef(0)

  const bar = useStickyBar()

  useEffect(() => {
    if (project) fetchSchema()
  }, [project, fetchSchema])

  useEffect(() => {
    writeFilterQueryParams(eventFilters.entries, propFilters)
  }, [eventFilters.entries, propFilters])

  const fetchEvents = useCallback(
    async (pageToken = '') => {
      if (!profileId) return
      setLoading(true)
      setError(null)
      const seq = ++requestRef.current
      try {
        const range = pageToken ? queryRangeRef.current : refreshTimeRange(timeRange, { exactEnd: true })
        queryRangeRef.current = range
        const resp = await activityRPC.getActivityFeed(
          { ...request, timeRange: toProtoTimeRange(range), pageSize: 200, pageToken },
          { headers },
        )
        // A filter change re-issues while the previous request is in flight, and there is no next
        // poll here to correct a stale answer that lands last.
        if (seq !== requestRef.current) return
        const nextToken = resp.nextPageToken
        if (pageToken) {
          setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...resp.events], nextToken })
        } else {
          // Nothing reads it yet on a first load, so the one request then is the one that the rows bring.
          if (resp.events.some(isAssistantCall)) askAgain()
          // Only a fresh load restamps `updated`; "Load more" appends rows fetched at the original time.
          setAnswer({
            query,
            dates: range && { from: range.from, to: range.to },
            rows: resp.events,
            nextToken,
            updated: new Date(),
          })
        }
      } catch (err) {
        if (seq !== requestRef.current) return
        console.error('Activity feed failed:', err)
        // A refused page token is refused again, so Retry starts from the top.
        const retryToken = errorReason(err) === 'INVALID_PAGE_TOKEN' ? '' : pageToken
        setError({ message: rpcErrorMessage(err, t`Failed to load activity feed`), pageToken, retryToken })
      } finally {
        if (seq === requestRef.current) setLoading(false)
      }
    },
    [profileId, request, query, timeRange, headers, activityRPC, setAnswer, askAgain],
  )

  useEffect(() => {
    if (project && profileId) fetchEvents()
  }, [project, profileId, fetchEvents])

  const handleRefresh = () => {
    trackFeature({ featureId: 'profile.activity.refresh', featureName: 'Refresh profile activity' })
    fetchEvents()
  }

  const groupedEvents = useMemo(() => {
    const groups: { label: string; events: ActivityEvent[] }[] = []
    let currentLabel = ''
    for (const event of events ?? []) {
      const d = tsToDate(event.occurTime)
      const label = d ? formatDay(d) : t`Unknown`
      if (label !== currentLabel) {
        currentLabel = label
        groups.push({ label, events: [] })
      }
      groups[groups.length - 1].events.push(event)
    }
    return groups
  }, [events])

  if (!project) return <NoProject title={t`User Activity`} icon={Activity} />

  return (
    <>
      <div
        ref={bar.watch}
        data-lost-on-reload={!!timeRange || undefined}
        className={cn(
          'sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter -mt-4 pt-1 pb-2 mb-4 space-y-2 border-b border-border/50',
          !bar.sticks && 'static',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={timeRange} onChange={setTimeRange} allowUnset />
          {/* ml-4 keeps the icon off the picker chip, so it reads as an action on the feed. */}
          <div className="ml-4 flex items-center gap-2 text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleRefresh}
              disabled={loading}
              aria-label={t`Refresh activity`}
              className="text-muted-foreground"
            >
              {loading && events ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            </Button>
            {lastUpdated && (
              <HoverSwap primary={t`Updated ${lastUpdatedLabel}`} secondary={formatDateTime(lastUpdated)} />
            )}
            {error && !error.pageToken && !!events?.length && (
              <LoadError message={error.message} retry={() => fetchEvents()} />
            )}
          </div>
        </div>
        <EventFilterBar
          filtersAtom={eventFilters.filtersAtom}
          events={schema?.events}
          schema={schema}
          schemaError={schemaError}
          maxEvents={QUERY_LIMITS.feedEvents}
          capReason={limitReached(eventFilters.entries.length, QUERY_LIMITS.feedEvents, 'events')?.reason}
        />
        <div className="flex flex-wrap items-center gap-2">
          {propFilters.map((f, i) => (
            <FilterChip key={i} filter={f} onRemove={() => removeFilter(i)} onUpdate={next => updateFilter(i, next)} />
          ))}
          <FilterBuilder
            schema={globalSchema}
            schemaError={globalSchemaError}
            onAdd={addFilter}
            disabled={limitReached(propFilters.length, QUERY_LIMITS.feedFilters, 'filters')}
          />
        </div>
      </div>

      {error && !events?.length ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Activity className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">{error.message}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchEvents()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : !events ? (
        <>
          <div className="mb-2 flex h-4 items-center gap-2">
            <Skeleton className="h-3 w-16 bg-muted-foreground/15" />
            <div className="h-px flex-1 bg-border" />
          </div>
          <TimelineSkeleton rows={12} />
        </>
      ) : events.length > 0 ? (
        <>
          {groupedEvents.map(group => (
            <DayGroup
              key={group.label}
              label={group.label}
              events={group.events}
              profileId={profileId!}
              range={dates ?? timeRange}
              now={now}
              assistants={assistants}
            />
          ))}

          {error?.pageToken && (
            <LoadError
              className="mt-4 mb-2 justify-center"
              message={error.message}
              retry={() => fetchEvents(error.retryToken)}
            />
          )}

          {!error && nextToken && (
            <div className="mb-8">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => fetchEvents(nextToken)}
                disabled={loading}
              >
                {loading ? <Loader2 className="animate-spin" /> : t`Load more events`}
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
          <Activity className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">
            <Trans>No events found</Trans>
          </p>
          <p className="text-xs">
            <Trans>No activity for this user</Trans>
          </p>
        </div>
      )}
    </>
  )
}

export default UserActivity
