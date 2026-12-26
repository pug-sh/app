import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ContactRound, Loader2, RefreshCw } from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { Profile } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { insightsRPCAtom, profilesRPCAtom } from '@/api/rpc'
import { CookielessNote } from '@/components/cookieless-note'
import { LocationLabel } from '@/components/country-flag'
import { DetailTooltip, tooltipPanelContent } from '@/components/detail-tooltip'
import { FilterBuilder, FilterChip } from '@/components/event-filters'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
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
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { readFilterQueryParams, writeFilterQueryParams } from '@/hooks/use-filter-query-params'
import { useFilterState } from '@/hooks/use-filter-state'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { useKeptPage } from '@/hooks/use-kept-page'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow, useRelativeTime } from '@/hooks/use-relative-time'
import { compactNumber } from '@/lib/format'
import { peopleChartHref } from '@/lib/open-in-insights'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { ProfileAvatar } from './_avatar'
import { ProfilesEmptyState } from './_cookieless'
import { resolveIdentity } from './_identity'
import { PropertiesTooltip } from './_properties-tooltip'
import {
  columnHeaderSort,
  DEFAULT_PROFILE_SORT,
  flipProfileSort,
  PROFILE_AUTO_PROPERTIES,
  type ProfileSort,
  type ProfileSortColumn,
  profileSortColumns,
  profileSortLabel,
  profileSortRequest,
  profileSortValueKind,
  sameProfileSort,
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

const formatSeen = (
  value: Profile['activity'] extends infer T ? T : never,
  key: 'firstSeen' | 'lastSeen',
  now: number,
) => {
  const date = tsToDate(value?.[key])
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
  sortedTrait,
  sortKind,
  now,
}: {
  profile: Profile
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
        {formatSeen(activity, 'lastSeen', now)}
      </td>
      <td className="py-3 pl-4 text-sm text-muted-foreground whitespace-nowrap">
        {formatSeen(activity, 'firstSeen', now)}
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
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const profilesRPC = useAtomValue(profilesRPCAtom)
  const initialFilterState = useMemo(() => readFilterQueryParams(), [])
  const [, keep] = useKeptPage<null>()
  const { propFilters, addFilter, updateFilter, removeFilter } = useFilterState(initialFilterState.propFilters)
  const [includeBots, setIncludeBots] = useIncludeBots()
  // Most recently active first unless the URL carries a sort.
  const [sort, setSort] = useState(initialFilterState.profileSort ?? DEFAULT_PROFILE_SORT)
  const request = useMemo(
    () => ({
      filterGroups:
        propFilters.length > 0 ? [{ filters: toProtoFilters(propFilters), operator: LogicalOperator.AND }] : [],
      filterGroupsOperator: LogicalOperator.AND,
      includeBots,
      ...profileSortRequest(sort),
    }),
    [propFilters, includeBots, sort],
  )
  const query = stringifyQueryKey({ projectId: project?.id, request })
  const { rows: profiles, nextToken, lastUpdated, setAnswer } = useLastAnswer<Profile>('profiles', query)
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

  // Measure the sticky filter bar so the sticky table header can sit just below it.
  const filterRef = useRef<HTMLDivElement>(null)
  const [filterH, setFilterH] = useState(0)
  useEffect(() => {
    const el = filterRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setFilterH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (initialFilterState.parseWarning) {
      toast.warning(initialFilterState.parseWarning, { id: 'profiles-filter-parse-warning' })
    }
  }, []) // Fire on mount; explicit toast id dedupes the StrictMode double-call in dev.

  useEffect(() => {
    writeFilterQueryParams([], propFilters, { profileSort: sort })
  }, [propFilters, sort])
  useEffect(() => keep(null))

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

  const fetchProfilesPage = useCallback(
    async (pageToken = '') => {
      if (!headers) return

      const requestId = ++latestProfilesRequestRef.current
      setLoading(true)
      setError(null)

      try {
        // A stream that ends without a message holds no profiles.
        let response: { profiles: Profile[]; nextPageToken: string } = { profiles: [], nextPageToken: '' }
        for await (const resp of profilesRPC.list({ ...request, pageToken }, { headers })) {
          response = resp
          break
        }

        if (requestId !== latestProfilesRequestRef.current) return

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
          setAnswer({ query, rows: response.profiles, nextToken, updated: new Date() })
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
        const fallback = pageToken ? t`Failed to load more profiles` : t`Failed to load profiles`
        setError({ message: rpcErrorMessage(err, fallback), pageToken })
        toastRPCError(err, fallback)
      } finally {
        if (requestId === latestProfilesRequestRef.current) {
          setLoading(false)
        }
      }
    },
    [headers, profilesRPC, request, query, setAnswer],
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
    setSort(next)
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

  if (!project) return <NoProject title={t`Profiles`} icon={ContactRound} />

  return (
    <Page title={t`Profiles`} description={sectionDescription('profiles')}>
      <div
        ref={filterRef}
        className="sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter -mt-4 pt-1 pb-2 mb-4 space-y-2 border-b border-border/50"
      >
        <div className="flex items-center gap-2 flex-wrap">
          {propFilters.map((filter, idx) => (
            <FilterChip
              key={`${filter.property}-${filter.operator}-${idx}`}
              filter={filter}
              onUpdate={next => updateFilter(idx, next)}
              onRemove={() => removeFilter(idx)}
            />
          ))}
          {!sameProfileSort(sort, DEFAULT_PROFILE_SORT) && (
            <SortChip
              label={profileSortLabel(sort)}
              mono={sort.key.kind === 'property'}
              direction={sort.direction}
              valueKind={sortKind}
              onFlip={() => handleSort(flipProfileSort(sort))}
              onRemove={() => handleSort(DEFAULT_PROFILE_SORT)}
            />
          )}
          <FilterBuilder
            schema={profileSchema}
            schemaError={schemaError}
            onAdd={addFilter}
            sort={filterSort}
            disabled={limitReached(propFilters.length, QUERY_LIMITS.profileFilters, 'filters')}
          />
          <IncludeBotsToggle includeBots={includeBots} onChange={setIncludeBots} />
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
            href={peopleChartHref({ propFilters, projectEvents })}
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
          <p className="text-sm font-medium mb-1">{error.message}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={reloadFromTop}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : profiles?.length === 0 ? (
        <ProfilesEmptyState filtered={propFilters.length > 0} schema={schema} schemaFailed={schemaError !== null} />
      ) : (
        <>
          <div className="mt-4 mb-2 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              <Trans>Profiles</Trans>
            </span>
            <span className="text-xs text-muted-foreground">{profiles?.length}</span>
          </div>
          <CookielessNote className="mb-3" />
          {/* Only clip keeps overflow-y visible for the sticky header; below xl, reach beats sticking. */}
          <div className="overflow-x-auto xl:overflow-x-clip">
            <table className="w-full border-collapse">
              <thead className="static z-9 bg-background xl:sticky" style={{ top: filterH }}>
                <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  <th className="min-w-35 py-2 pr-3 text-left font-medium">
                    <Trans>User</Trans>
                  </th>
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
                    label={t`Last Seen`}
                    {...activityHeader('lastSeen')}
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
              {!profiles && <SkeletonRows className="h-[63.5px]" blocks={SKELETON_BLOCKS} />}
              <tbody>
                {profiles?.map(profile => (
                  <ProfileRow
                    key={profile.id}
                    profile={profile}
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
