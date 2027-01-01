import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue } from 'jotai'
import { ContactRound, Loader2, RefreshCw } from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ListResponse, Profile, ProfileFunnelSummary } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { insightsRPCAtom, profilesRPCAtom } from '@/api/rpc'
import { CookielessNote } from '@/components/cookieless-note'
import { LocationLabel } from '@/components/country-flag'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { DetailTooltip, tooltipPanelContent } from '@/components/detail-tooltip'
import { FilterBuilder, FilterChip } from '@/components/event-filters'
import { EventQueryRow } from '@/components/event-filters/event-query-row'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { EventChip } from '@/components/event-filters/pickers'
import type { FilterBuilderSort, SortValueKind } from '@/components/event-filters/sort-options'
import HoverSwap from '@/components/hover-swap'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import Page from '@/components/layout/page'
import { sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { OnwardLink } from '@/components/onward-link'
import { PlatformStackLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { SkeletonRows } from '@/components/skeleton-rows'
import { SortChip, SortHeader } from '@/components/sort-controls'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom, activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { createEntry, useEventFilters } from '@/hooks/use-event-filters'
import { readFilterQueryParams, writeFilterQueryParams } from '@/hooks/use-filter-query-params'
import { useFilterState } from '@/hooks/use-filter-state'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { useKeptPage } from '@/hooks/use-kept-page'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow, useRelativeTime } from '@/hooks/use-relative-time'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { CRAWLER_REQUEST_EVENT, readsBotOnlyData } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { compactNumber } from '@/lib/format'
import { funnelCondition, withBots } from '@/lib/funnel-people'
import { formatCount } from '@/lib/intl'
import { listedChartHref, peopleChartHref } from '@/lib/open-in-insights'
import { pathCondition } from '@/lib/path-people'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { hasSavedEvent } from '@/lib/saved-events'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { ProfileAvatar } from './_avatar'
import { ProfilesEmptyState } from './_cookieless'
import { addressRange, eventConditionRequest, eventNumbers } from './_event'
import { EventLabel } from './_event-label'
import { FunnelEntry, listableOf, PeopleNotes, Tries, triedBy } from './_funnel'
import { resolveIdentity } from './_identity'
import { PathEntry } from './_path'
import { PropertiesTooltip } from './_properties-tooltip'
import { hasPassiveAtom, SeenByChip, seenAt, seenHead } from './_seen-by'
import {
  columnHeaderSort,
  defaultProfileSort,
  flipProfileSort,
  PROFILE_AUTO_PROPERTIES,
  type ProfileSort,
  type ProfileSortColumn,
  profileSortColumns,
  profileSortLabel,
  profileSortRequest,
  profileSortValueKind,
  type SeenColumn,
  sameProfileSort,
  seenColumnOf,
  sortedTableColumn,
  toProfileSort,
} from './_sort'
import StatusDot from './_status-dot'
import { traitValueText } from './_trait-value'

const normalizeProfileId = (profileId: string) => profileId.trim()

const formatLocation = (profile: Profile) => {
  const activity = profile.activity
  if (!activity) return { secondary: '', city: undefined, country: undefined, region: undefined }

  const city = activity.city || undefined
  const country = activity.country || undefined
  const region = activity.region || ''
  const secondary = region && region.toLowerCase() !== (city || '').toLowerCase() ? region : ''
  return { secondary, city, country, region: region || undefined }
}

const formatSeen = (date: Date | null, now: number) => {
  if (!date) return '–'

  return <HoverSwap primary={formatRelative(date, now)} secondary={formatDateTime(date)} />
}

// grid-cols-1 is minmax(0, 1fr): no min-content width, so truncated text can't widen the table past the clipping
// wrapper. min-w-32 keeps squeezed columns readable; the inner div keeps tooltip triggers from stretching.
const ShrinkableCell = ({ children }: { children: ReactNode }) => (
  <div className="grid min-w-32 grid-cols-1">
    <div>{children}</div>
  </div>
)

// Memoized, so Load more's spinner doesn't redraw every row already listed; `now` redraws it on the page's clock.
const ProfileRow = memo(function ProfileRow({
  profile,
  eventNumber,
  tries,
  seen,
  sortedTrait,
  sortKind,
  now,
}: {
  profile: Profile
  // Undefined on a list that isn't about an event, and null until the number arrives.
  eventNumber: string | null | undefined
  // The same for a list of the people behind a funnel's tries.
  tries: ProfileFunnelSummary | null | undefined
  // What the Last Seen column goes by.
  seen: SeenColumn
  sortedTrait: string | undefined
  sortKind: SortValueKind
  now: number
}) {
  const profileId = normalizeProfileId(profile.id)
  const activity = profile.activity
  const location = formatLocation(profile)
  const identity = resolveIdentity(profile)
  const traitText = sortedTrait === undefined ? undefined : traitValueText(profile.properties, sortedTrait)

  return (
    <tr className="border-b border-border/50 transition-colors hover:bg-muted/40">
      <td className="py-3 pr-3 text-sm">
        <ShrinkableCell>
          <DetailTooltip
            detail={<PropertiesTooltip profileId={profileId} properties={profile.properties} />}
            contentClassName={tooltipPanelContent}
            className="items-center gap-3"
          >
            <div className="relative shrink-0">
              <ProfileAvatar identity={identity} bot={activity?.bot} className="size-7 rounded-md" />
              <span className="absolute -right-0.5 -bottom-0.5">
                {/* Whether they are there, which only their active events tell, whatever the list goes by. */}
                <StatusDot lastSeen={tsToDate(activity?.lastSeen)} className="size-2" />
              </span>
            </div>
            <div className="min-w-0">
              <ProjectLink
                href={`/profiles/${encodeURIComponent(profileId)}`}
                translate="no"
                className={cn(
                  'block truncate font-medium text-foreground hover:text-link',
                  identity.isFallback && 'font-mono',
                )}
              >
                {identity.name}
              </ProjectLink>
              <div translate="no" className="truncate text-xs text-muted-foreground">
                {identity.email ? identity.email : <span className="font-mono">{profileId}</span>}
              </div>
            </div>
          </DetailTooltip>
        </ShrinkableCell>
      </td>
      {tries !== undefined && (
        <td className="py-3 pr-5">
          {tries ? <Tries summary={tries} /> : <Skeleton className="h-3 w-20 bg-muted-foreground/15" />}
        </td>
      )}
      {eventNumber !== undefined && (
        <td className="py-3 pr-8 text-right text-sm tabular-nums">
          {eventNumber ?? <Skeleton className="ml-auto h-3 w-8 bg-muted-foreground/15" />}
        </td>
      )}
      <td className="py-3 pr-3 text-sm text-muted-foreground">
        <ShrinkableCell>
          {location.city || location.country ? (
            <LocationLabel city={location.city} region={location.region} country={location.country} flagSize={20} />
          ) : (
            '–'
          )}
          {location.secondary && (
            <div translate="no" className="truncate text-xs text-muted-foreground">
              {location.secondary}
            </div>
          )}
        </ShrinkableCell>
      </td>
      <td className="py-3 pr-3 text-sm text-muted-foreground">
        <ShrinkableCell>
          <PlatformStackLabel
            browser={activity?.browser}
            browserVersion={activity?.browserVersion}
            os={activity?.os}
            osVersion={activity?.osVersion}
            device={activity?.device}
            bot={activity?.bot}
            iconSize={16}
          />
        </ShrinkableCell>
      </td>
      <td className="py-3 pl-4 text-right text-sm tabular-nums">{compactNumber(activity?.pageviews ?? 0)}</td>
      <td className="py-3 pl-4 text-right text-sm tabular-nums">{compactNumber(activity?.totalEvents ?? 0)}</td>
      <td className="py-3 pl-4 text-right text-sm tabular-nums">{compactNumber(activity?.sessions ?? 0)}</td>
      <td className="py-3 pl-6 pr-3 text-sm text-muted-foreground whitespace-nowrap">
        {formatSeen(seenAt(activity, seen), now)}
      </td>
      <td className="py-3 pl-4 text-sm text-muted-foreground whitespace-nowrap">
        {formatSeen(tsToDate(activity?.firstSeen), now)}
      </td>
      {sortedTrait !== undefined && (
        <td
          className={cn(
            'py-3 pl-4 text-sm',
            sortKind === 'number' ? 'text-right tabular-nums' : 'text-muted-foreground',
          )}
        >
          <ShrinkableCell>
            <span translate="no" title={traitText} className="block truncate">
              {traitText ?? '–'}
            </span>
          </ShrinkableCell>
        </td>
      )}
    </tr>
  )
})

const SKELETON_BLOCKS = [
  ['size-7', 'h-3 w-22'],
  'h-3 w-24',
  'h-3 w-24',
  'ml-auto h-3 w-6',
  'ml-auto h-3 w-8',
  'ml-auto h-3 w-6',
  'ml-6 h-3 w-14',
  'ml-4 h-3 w-14',
]

const Profiles = () => {
  const project = useAtomValue(activeProjectAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const profilesRPC = useAtomValue(profilesRPCAtom)
  const initialFilterState = useMemo(() => readFilterQueryParams(undefined, { anyEvent: true }), [])
  const [keptRange, keep] = useKeptPage<TimeRange>()
  const { propFilters, addFilter, updateFilter, removeFilter } = useFilterState(initialFilterState.propFilters)
  // The chart the list is about, if any: one step of a funnel, or one place in a user flow, over the same dates as an
  // event's.
  const [funnel, setFunnel] = useState(initialFilterState.funnelPeople)
  const [path, setPath] = useState(funnel ? undefined : initialFilterState.pathPeople)
  const chart = funnel ?? path
  const { events: saved } = useSavedEvents(hasSavedEvent(chart?.spec))
  const property = funnel && triedBy(funnel.spec)
  // The event the list is about, if any, and its dates: only who did it in them is listed. It has one or the other.
  const {
    entries,
    filtersAtom,
    reset: setEntries,
  } = useEventFilters(chart ? [] : initialFilterState.eventFilters.slice(0, 1))
  const entry = entries.at(0)
  const [range, setRange] = useState(
    () => refreshTimeRange(keptRange) ?? initialFilterState.timeRange ?? defaultRange(),
  )
  const [includeBots, setIncludeBots] = useIncludeBots()
  const botsForced = !!entry && readsBotOnlyData([entry.kind], entry.filters)
  // The sort someone picked, on this visit or in the URL. A sort by the event goes when the event does.
  const [picked, setPicked] = useState(initialFilterState.profileSort)
  const defaultSort = defaultProfileSort(!!entry)
  const sort = picked && (entry || sortedTableColumn(picked) !== 'event') ? picked : defaultSort
  // Which events the list goes by when it goes by when somebody was last seen. There is a choice only in a project that
  // has passive events, or where the address made one already.
  const [{ has: hasPassive }, rememberPassive] = useAtom(hasPassiveAtom(project?.id ?? ''))
  const seen = seenColumnOf(sort)
  const choosesSeen = !!seen && (hasPassive || seen !== 'lastSeen')
  // Where the sort chip's removal leads. The choice has a chip of its own, so removing the sort leaves it.
  const restingSort: ProfileSort = seen && !entry ? { ...sort, direction: 'desc' } : defaultSort
  const request = useMemo(
    () => ({
      filterGroups:
        propFilters.length > 0 ? [{ filters: toProtoFilters(propFilters), operator: LogicalOperator.AND }] : [],
      filterGroupsOperator: LogicalOperator.AND,
      // A chart counts bots or not by itself, and its list does as it does.
      includeBots: chart ? chart.spec.includeBots : includeBots || botsForced,
      // One page a request: without a size the server starts on the next one, which nobody reads.
      pageSize: 100,
      ...profileSortRequest(sort),
    }),
    [propFilters, chart, includeBots, botsForced, sort],
  )
  // Made of what is asked, since the entry's own id is new on every visit. A preset by its name, since its dates move
  // with the clock.
  const condition =
    (funnel && funnelCondition(funnel, range)) ??
    (path && pathCondition(path, range)) ??
    (entry && eventConditionRequest(entry, range))
  const aboutKey = condition && stringifyQueryKey({ ...condition, timeRange: range.label ?? range })
  const query = stringifyQueryKey({ projectId: project?.id, request, aboutKey })
  const {
    rows: profiles,
    about,
    dates,
    counted,
    nextToken,
    lastUpdated,
    setAnswer,
  } = useLastAnswer<Profile>('profiles', query)
  const [loading, setLoading] = useState(true)
  // Carries the failed request's own page token: a filter or toggle change re-runs page one while
  // nextToken still holds the previous query's cursor, so retrying off nextToken would append page
  // two of the old query to stale rows.
  const [error, setError] = useState<{ message: string; pageToken: string } | null>(null)
  const [schema, setSchema] = useState<GetFilterSchemaResponse | null>(null)
  const [schemaError, setSchemaError] = useState<string | null>(null)
  // The project's events as last read, for the link to Insights: it stays as it is while a refresh reads them again.
  const [projectEvents, setProjectEvents] = useState<EventNameMeta[] | null>(null)
  // Bumped by reloadFromTop, so an empty list's count gets a schema as current as the list: the one read
  // at mount can predate the project's first navigation event, or have failed.
  const [schemaReloadKey, setSchemaReloadKey] = useState(0)
  // "just now" before the first answer, as it will be then.
  const lastUpdatedLabel = useRelativeTime(lastUpdated) || formatRelative(new Date())
  const now = useNow()
  const latestProfilesRequestRef = useRef(0)
  // The dates page one was asked with. A preset's move with the clock, and the server takes a page token only with the
  // dates it was issued for.
  const askedRangeRef = useRef(range)

  const bar = useStickyBar()
  // An event's column or a trait's can make the table wider than the page, by as much as its name is long.
  const [fits, setFits] = useState(true)
  const boxRef = useCallback((box: HTMLDivElement) => {
    const table = box.firstElementChild as HTMLTableElement
    const ro = new ResizeObserver(() => setFits(table.offsetWidth <= box.clientWidth))
    ro.observe(box)
    ro.observe(table)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (initialFilterState.parseWarning) {
      toast.warning(initialFilterState.parseWarning, { id: 'profiles-filter-parse-warning' })
    }
  }, []) // Fire on mount; explicit toast id dedupes the StrictMode double-call in dev.

  useEffect(() => {
    const timeRange = chart || entries.length > 0 ? addressRange(range) : undefined
    writeFilterQueryParams(entries, propFilters, {
      funnelPeople: funnel,
      pathPeople: path,
      profileSort: sort,
      timeRange,
    })
  }, [entries, chart, funnel, path, propFilters, sort, range])
  useEffect(() => keep(range))

  useEffect(() => {
    if (!project || !headers) {
      setSchema(null)
      setSchemaError(null)
      return
    }

    let cancelled = false
    setSchema(null)
    setSchemaError(null)

    const loadSchema = async () => {
      try {
        const resp = await insightsRPC.getFilterSchema({ eventKind: '' }, { headers })
        if (cancelled) return
        setSchema(resp)
        setProjectEvents(resp.events)
      } catch (err) {
        if (cancelled) return
        console.error('fetchFilterSchema for profiles failed:', err)
        setSchema(null)
        setSchemaError(err instanceof Error ? err.message : t`Failed to load filter schema`)
        setProjectEvents(known => known ?? [])
      }
    }

    void loadSchema()
    return () => {
      cancelled = true
    }
  }, [project, headers, insightsRPC, schemaReloadKey])

  const profileSchema = useMemo<GetFilterSchemaResponse | null>(() => {
    if (!schema) return null
    return {
      ...schema,
      events: [],
      autoPropertyKeys: schema.autoPropertyKeys.filter(pk => Object.hasOwn(PROFILE_AUTO_PROPERTIES, pk.name)),
      customPropertyKeys: [],
      profilePropertyKeys: schema.profilePropertyKeys,
    }
  }, [schema])

  // Crawlers are never people, so their requests would list nobody.
  const events = useMemo(() => schema?.events.filter(event => event.name !== CRAWLER_REQUEST_EVENT) ?? [], [schema])

  const fetchProfilesPage = useCallback(
    async (pageToken = '') => {
      if (!headers) return

      const requestId = ++latestProfilesRequestRef.current
      setLoading(true)
      setError(null)
      if (!pageToken) askedRangeRef.current = refreshTimeRange(range, { exactEnd: true }) ?? range
      const eventCondition = entry && eventConditionRequest(entry, askedRangeRef.current)
      const asked = {
        eventCondition,
        funnelCondition: funnel && funnelCondition(funnel, askedRangeRef.current),
        pathCondition: path && pathCondition(path, askedRangeRef.current),
      }

      try {
        // A stream that ends without a message holds no profiles.
        let response: Pick<ListResponse, 'profiles' | 'nextPageToken' | 'funnelCounts' | 'pathCounts'> &
          Partial<Pick<ListResponse, 'hasPassiveEvents'>> = { profiles: [], nextPageToken: '' }
        for await (const resp of profilesRPC.list({ ...request, ...asked, pageToken }, { headers })) {
          response = resp
          break
        }

        if (requestId !== latestProfilesRequestRef.current) return

        // The first page says whether there are passive events. Without them, a list by one goes by nothing, and a server
        // from before them lists in an order of its own, so it goes by when they were last seen instead.
        const { hasPassiveEvents } = response
        if (!pageToken && hasPassiveEvents !== undefined) {
          rememberPassive({ has: hasPassiveEvents })
          if (!hasPassiveEvents && seen && seen !== 'lastSeen') {
            setPicked({ key: { kind: 'column', column: 'lastSeen' }, direction: sort.direction })
            return
          }
        }

        // A server from before lists by event drops what it doesn't know in the JSON, the condition and the sort by the
        // event alike, and lists everybody. Whoever did the event has their count, so one missing gives it away.
        if (eventCondition && response.profiles.some(profile => !profile.eventSummary)) {
          setError({ message: t`This server can't list people by an event yet`, pageToken: '' })
          setAnswer(null)
          return
        }
        // One from before lists by a chart does the same. The first page of such a list always has its counts.
        const { funnelCounts, pathCounts } = response
        const counts = funnel ? funnelCounts : pathCounts
        if (chart && !pageToken && !counts) {
          const message = funnel
            ? t`This server can't list a funnel's people yet`
            : t`This server can't list the people of a user flow yet`
          setError({ message, pageToken: '' })
          setAnswer(null)
          return
        }

        const nextToken = response.nextPageToken
        if (pageToken) {
          // A person's sort key can move between pages (an identify merging older history moves first
          // seen earlier), so a later page can repeat someone already listed. Keep the first row.
          setAnswer(prev => {
            const listed = new Set(prev?.rows.map(p => p.id))
            const more = response.profiles.filter(p => !listed.has(p.id))
            return prev && { ...prev, rows: [...prev.rows, ...more], nextToken }
          })
        } else {
          // Only a fresh load restamps `updated`. "Load more" appends rows below ones still fetched at the
          // original time, so bumping it there would overstate how current the list is.
          const { from, to } = askedRangeRef.current
          const listable = counts && request.filterGroups.length === 0 ? listableOf(counts) : undefined
          setAnswer({
            query,
            about: aboutKey,
            dates: { from, to },
            counted: counts && {
              funnel: funnel && funnelCounts && { ...funnel, count: Number(funnelCounts.count) },
              counts,
              listable,
            },
            rows: response.profiles,
            nextToken,
            updated: new Date(),
          })
        }
      } catch (err) {
        if (requestId !== latestProfilesRequestRef.current) return
        // On a Load more, InvalidArgument can only be the page token: page one just accepted the same
        // filters, sort and bots setting. Resending a refused token (one an older server minted, met
        // across a deploy) is refused again, so Retry starts over from the first page instead.
        if (pageToken && err instanceof ConnectError && err.code === Code.InvalidArgument) {
          console.error('The list changed since it loaded:', err)
          setError({ message: t`The list changed since it loaded`, pageToken: '' })
          toast.error(t`The list changed since it loaded. Retry reloads it from the top.`)
          return
        }
        // The usual words for these two also offer fewer breakdowns, which a list has none of.
        const reason = errorReason(err)
        if (aboutKey && (reason === 'QUERY_TOO_SLOW' || reason === 'QUERY_TOO_MUCH_MEMORY')) {
          const message = t`These dates hold too many events to list. Pick a shorter time range.`
          console.error('These dates hold too many events to list:', err)
          setError({ message, pageToken })
          toast.error(message)
        } else {
          const fallback = pageToken ? t`Failed to load more profiles` : t`Failed to load profiles`
          setError({ message: rpcErrorMessage(err, fallback), pageToken })
          toastRPCError(err, fallback)
        }
        // Rows asked for under another event or step, or under none, go: those people may never have done this one. After
        // the error, since setAnswer draws at once and takes it along.
        setAnswer(prev => (prev?.about === aboutKey ? prev : null))
      } finally {
        if (requestId === latestProfilesRequestRef.current) {
          setLoading(false)
        }
      }
    },
    [
      headers,
      profilesRPC,
      request,
      entry,
      chart,
      funnel,
      path,
      range,
      aboutKey,
      query,
      setAnswer,
      rememberPassive,
      seen,
      sort.direction,
    ],
  )

  useEffect(() => {
    if (project) fetchProfilesPage()
  }, [project, fetchProfilesPage])

  // Page one again, dropping any pages loaded via "Load more", and the event schema with it, so an empty
  // list shows its count once the project's first navigation event lands or a failed schema loads.
  const reloadFromTop = () => {
    setSchemaReloadKey(key => key + 1)
    fetchProfilesPage()
  }

  // trackFeature sits here rather than in fetchProfilesPage() because that also runs on mount and on
  // every filter change; only this handler is a deliberate click. Named explicitly since an icon-only
  // button autocaptures as tag `svg` with no text.
  const handleRefresh = () => {
    trackFeature({ featureId: 'profiles.refresh', featureName: 'Refresh profiles' })
    reloadFromTop()
  }

  // The column headers, the sort chip and + Filter all call this. A new sort reloads page one through
  // fetchProfilesPage's dependency on it, since a page token only seeks under the sort it was issued for.
  // A sort equal to the one in force returns early: it isn't counted as a sort, and as a new object it would
  // reload the list.
  const handleSort = (next: ProfileSort) => {
    if (sameProfileSort(next, sort)) return
    trackFeature({ featureId: 'profiles.sort', featureName: 'Sort profiles' })
    setPicked(next)
  }

  // In the same direction, since only the events change. Not counted as a sort: it has a count of its own.
  const chooseSeen = (column: SeenColumn) => {
    if (column === seen) return
    trackFeature({ featureId: 'profiles.seen_by', featureName: 'Choose last seen in profiles' })
    setPicked({ key: { kind: 'column', column }, direction: sort.direction })
  }

  // Starts over with who did it most in the last 30 days, whatever sort was picked before.
  const addEvent = (kind: string) => {
    trackFeature({ featureId: 'profiles.add_event', featureName: 'Add event to profiles' })
    setEntries([createEntry(kind)])
    setRange(defaultRange())
    setPicked(undefined)
  }

  // + Filter offers a sort only where toProfileSort makes one, so it never asks for a sort the server refuses.
  const filterSort: FilterBuilderSort = {
    activity: profileSortColumns(),
    canSortProperty: (property, source) => toProfileSort({ kind: 'property', property, source }, 'desc') !== undefined,
    onSort: (target, direction) => {
      const next = toProfileSort(target, direction)
      if (next) handleSort(next)
    },
  }

  const sortKind = profileSortValueKind(sort, profileSchema)
  const sortedColumn = sortedTableColumn(sort)
  const activityHeader = (column: ProfileSortColumn) => ({
    direction: sortedColumn === column ? sort.direction : undefined,
    onClick: () => handleSort(columnHeaderSort(sort, column)),
  })
  // Country and Platform show System properties, so each sorts only while one of its properties is the sort.
  const propertyHeader = (column: 'country' | 'platform') => {
    if (sortedColumn !== column) return { direction: undefined, onClick: undefined }
    return { direction: sort.direction, onClick: () => handleSort(flipProfileSort(sort)) }
  }
  // A trait has no column of its own, so the table adds one showing the sorted trait's values.
  const sortedTrait = sortedColumn === 'trait' && sort.key.kind === 'property' ? sort.key.property : undefined

  const numbers = useMemo(() => (entry && profiles ? eventNumbers(profiles, entry) : []), [entry, profiles])
  // Rows stay up while another event or step loads, and their numbers mustn't stand under its name.
  const eventNumber = (row: number) => {
    if (!entry) return undefined
    return about === aboutKey ? numbers[row] : null
  }
  const triesOf = ({ funnelSummary }: Profile) => {
    if (!property) return undefined
    return about === aboutKey && funnelSummary ? funnelSummary : null
  }
  // How many are listed, and of how many where a chart's counts say so.
  const headCount = (rows: number) => {
    const count = formatCount(rows)
    if (!nextToken) return count
    const all = counted?.listable ?? 0
    const total = formatCount(all)
    return all > rows ? t({ message: `${count} of ${total}`, context: 'how many of a list are shown' }) : `${count}+`
  }

  if (!project) return <NoProject title={t`Profiles`} icon={ContactRound} />

  return (
    <Page title={t`Profiles`} description={sectionDescription('profiles')}>
      <div
        ref={bar.watch}
        className={cn(
          'sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter -mt-4 pt-1 pb-2 mb-4 space-y-2 border-b border-border/50',
          !bar.sticks && 'static',
        )}
      >
        {funnel && (
          <FunnelEntry
            people={funnel}
            dates={<DateRangePicker value={range} onChange={next => next && setRange(next)} />}
            onStep={step => setFunnel({ ...funnel, step })}
            onRemove={() => setFunnel(undefined)}
          />
        )}
        {path && (
          <PathEntry
            people={path}
            dates={<DateRangePicker value={range} onChange={next => next && setRange(next)} />}
            onRemove={() => setPath(undefined)}
          />
        )}
        {entry && (
          <EventQueryRow
            key={entry.id}
            filtersAtom={filtersAtom}
            entry={entry}
            events={events}
            eventsLoaded={schema !== null}
            schema={schema}
            schemaError={schemaError}
            anyEvent
            dates={<DateRangePicker value={range} onChange={next => next && setRange(next)} />}
          />
        )}
        <div className="flex items-center gap-2 flex-wrap">
          {propFilters.map((filter, idx) => (
            <FilterChip
              key={`${filter.property}-${filter.operator}-${idx}`}
              filter={filter}
              onUpdate={next => updateFilter(idx, next)}
              onRemove={() => removeFilter(idx)}
            />
          ))}
          {!sameProfileSort(sort, restingSort) && (
            <SortChip
              label={entry && sortedColumn === 'event' ? <EventLabel entry={entry} /> : profileSortLabel(sort)}
              mono={sort.key.kind === 'property'}
              direction={sort.direction}
              valueKind={sortKind}
              onFlip={() => handleSort(flipProfileSort(sort))}
              onRemove={() => handleSort(restingSort)}
            />
          )}
          {choosesSeen && <SeenByChip value={seen} onChange={chooseSeen} />}
          {!entry && !chart && (
            <EventChip
              value=""
              onChange={addEvent}
              events={events}
              eventsLoaded={schema !== null}
              schemaError={schemaError}
            />
          )}
          <FilterBuilder
            schema={profileSchema}
            schemaError={schemaError}
            onAdd={addFilter}
            sort={filterSort}
            disabled={limitReached(propFilters.length, QUERY_LIMITS.profileFilters, 'filters')}
          />
          <IncludeBotsToggle
            includeBots={chart ? chart.spec.includeBots : includeBots}
            forced={botsForced}
            onChange={bots => {
              if (funnel) setFunnel(withBots(funnel, bots))
              else if (path) setPath(withBots(path, bots))
              else setIncludeBots(bots)
            }}
          />
          {/* Sits in the sticky bar, not the page header, so it stays reachable once you scroll. The
              ml-4 keeps the icon off the filter controls: butted straight against them, it reads as
              one of their controls rather than an action on the table. The timestamp is the only
              confirmation a refresh returning no new rows can give: it resets to "just now" when
              nothing else on screen changes. */}
          <div className="ml-4 flex items-center gap-2 text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleRefresh}
              disabled={loading}
              aria-label={t`Refresh profiles`}
              className="text-muted-foreground"
            >
              {loading && profiles ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            </Button>
            {/* Holds its room before the first answer, or on a phone the link would drop a line once it comes. */}
            <span className={cn('inline-grid', !lastUpdated && 'invisible')}>
              <HoverSwap
                primary={t`Updated ${lastUpdatedLabel}`}
                secondary={formatDateTime(lastUpdated ?? new Date())}
              />
            </span>
            {error && !error.pageToken && !!profiles?.length && (
              <LoadError message={error.message} retry={() => fetchProfilesPage()} />
            )}
          </div>
          <OnwardLink
            href={
              chart
                ? listedChartHref(chart, { range: dates ?? range, propFilters, saved })
                : peopleChartHref({
                    entry,
                    range: dates ?? range,
                    timeZone,
                    propFilters,
                    includeBots,
                    projectEvents,
                  })
            }
            onClick={() =>
              trackFeature({ featureId: 'profiles.open_insights', featureName: 'Open profiles in Insights' })
            }
            className="ml-auto"
          >
            <Trans>Open in Insights</Trans>
          </OnwardLink>
        </div>
      </div>

      {error && !profiles?.length ? (
        <div className="flex flex-col items-center justify-center py-16">
          <ContactRound className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1 text-center">{error.message}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={reloadFromTop}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : profiles?.length === 0 ? (
        <ProfilesEmptyState
          filtered={propFilters.length > 0 || !!entry || !!chart}
          note={counted && <PeopleNotes counted={counted} className="max-w-sm text-center" />}
          schema={schema}
          schemaFailed={schemaError !== null}
        />
      ) : (
        <>
          <div className="mt-4 mb-2 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              <Trans>Profiles</Trans>
            </span>
            <span className="text-xs text-muted-foreground">{profiles && headCount(profiles.length)}</span>
          </div>
          {counted && <PeopleNotes counted={counted} className="mb-3" />}
          {!counted && !chart && <CookielessNote className="mb-3" />}
          {/* Only clip keeps overflow-y visible for the sticky header. Where the table doesn't fit, reach beats
              sticking. */}
          <div ref={boxRef} className={fits ? 'overflow-x-clip' : 'overflow-x-auto'} data-fits-paper>
            <table className="w-full border-collapse">
              <thead
                className={cn('z-9 bg-background', fits && 'sticky', !bar.sticks && 'z-10')}
                style={{ top: bar.below }}
              >
                <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  <th className="min-w-35 py-2 pr-3 text-left font-medium">
                    <Trans>User</Trans>
                  </th>
                  {/* Beside the name: at the end, where a sorted trait goes, a laptop's screen may not show it. */}
                  {property && (
                    <th
                      translate="no"
                      title={property}
                      className="max-w-48 truncate py-2 pr-5 text-left font-mono font-medium normal-case tracking-normal"
                    >
                      {property}
                    </th>
                  )}
                  {entry && (
                    <SortHeader
                      label={<EventLabel entry={entry} />}
                      {...activityHeader('event')}
                      align="right"
                      className="w-[11%] pr-8"
                    />
                  )}
                  <SortHeader label={t`Country`} {...propertyHeader('country')} className="w-[14%] min-w-35 pr-3" />
                  <SortHeader label={t`Platform`} {...propertyHeader('platform')} className="w-[14%] min-w-35 pr-3" />
                  <SortHeader label={t`Views`} {...activityHeader('views')} align="right" className="w-[6%] pl-4" />
                  <SortHeader label={t`Events`} {...activityHeader('events')} align="right" className="w-[7%] pl-4" />
                  <SortHeader
                    label={t`Sessions`}
                    {...activityHeader('sessions')}
                    align="right"
                    className="w-[8%] pl-4"
                  />
                  <SortHeader
                    label={seenHead(seen ?? 'lastSeen')}
                    {...activityHeader(seen ?? 'lastSeen')}
                    className="w-[13%] min-w-34 pl-6 pr-3"
                  />
                  <SortHeader
                    label={t`First Seen`}
                    {...activityHeader('firstSeen')}
                    className="w-[11%] min-w-29 pl-4"
                  />
                  {sortedTrait !== undefined && (
                    <SortHeader
                      label={
                        <span
                          translate="no"
                          title={sortedTrait}
                          className="inline-block max-w-48 truncate align-bottom font-mono normal-case tracking-normal"
                        >
                          {sortedTrait}
                        </span>
                      }
                      direction={sort.direction}
                      onClick={() => handleSort(flipProfileSort(sort))}
                      align={sortKind === 'number' ? 'right' : 'left'}
                      className="pl-4"
                    />
                  )}
                </tr>
              </thead>
              {!profiles && (
                <SkeletonRows
                  className="h-[63.5px]"
                  blocks={SKELETON_BLOCKS.toSpliced(
                    1,
                    0,
                    ...(property ? ['h-3 w-20'] : []),
                    ...(entry ? ['mr-8 ml-auto h-3 w-8'] : []),
                  )}
                />
              )}
              <tbody>
                {profiles?.map((profile, row) => (
                  <ProfileRow
                    key={profile.id}
                    profile={profile}
                    eventNumber={eventNumber(row)}
                    tries={triesOf(profile)}
                    seen={seen ?? 'lastSeen'}
                    sortedTrait={sortedTrait}
                    sortKind={sortKind}
                    now={now}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {error?.pageToken && (
            <LoadError
              className="mt-4 mb-2 justify-center"
              message={error.message}
              retry={() => fetchProfilesPage(error.pageToken)}
            />
          )}

          {!error && nextToken && (
            <div className="mt-4 mb-8">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => fetchProfilesPage(nextToken)}
                disabled={loading}
              >
                {loading ? <Loader2 className="animate-spin" /> : t`Load more profiles`}
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  )
}

export default Profiles
