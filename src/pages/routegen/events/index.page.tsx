import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, ChevronDown, ChevronRight, List, Loader2, RefreshCw, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import { LocationLabel } from '@/components/country-flag'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { EventActions } from '@/components/event-actions'
import { EventPeek } from '@/components/event-cards/peek'
import { EventDetails } from '@/components/event-details'
import { EventFilterBar, FilterBuilder, FilterChip } from '@/components/event-filters'
import { toProtoEventFilters, toProtoFilters } from '@/components/event-filters/filter-proto'
import type { FilterBuilderSort } from '@/components/event-filters/sort-options'
import { picksVisits } from '@/components/event-filters/visit-filters'
import HoverSwap from '@/components/hover-swap'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import { InlineEventProps } from '@/components/inline-event-props'
import Page from '@/components/layout/page'
import { sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { OnwardLink } from '@/components/onward-link'
import { PlatformLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { SkeletonRows } from '@/components/skeleton-rows'
import { SortChip, SortHeader } from '@/components/sort-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { useEventFilters } from '@/hooks/use-event-filters'
import { readFilterQueryParams, writeFilterQueryParams } from '@/hooks/use-filter-query-params'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { useKeptPage } from '@/hooks/use-kept-page'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow, useRelativeTime } from '@/hooks/use-relative-time'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { botOf, deviceModelOf, platformOf } from '@/lib/auto-properties'
import { isComposing } from '@/lib/composing'
import { isCookielessId } from '@/lib/cookieless'
import { CRAWLER_REQUEST_EVENT, crawlerOf, isCrawlerId, readsBotOnlyData } from '@/lib/crawlers'
import { defaultRange, refreshTimeRange } from '@/lib/date-presets'
import { getSeriesColor, seriesInk } from '@/lib/event-colors'
import { formatCount } from '@/lib/intl'
import { eventListChartHref } from '@/lib/open-in-insights'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'
import { structGet, structToEntries } from '@/lib/struct'
import { formatDateTime, toProtoTimeRange, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { resolveInlineProps } from '@/lib/well-known-events'
import {
  clampEventSort,
  columnHeaderSort,
  DEFAULT_EVENT_SORT,
  EVENT_PAGE_SIZE,
  type EventSort,
  type EventSortColumn,
  eventSortLabel,
  eventSortRequest,
  eventSortValueKind,
  flipEventSort,
  isTimeSort,
  SORTED_EVENTS_LIMIT,
  sameEventSort,
  sortedTableColumn,
  sortRangeReason,
  toEventSort,
} from './_sort'
import { CrawlerLabel } from './crawler-label'
import {
  fetchFilterSchemaAtom,
  filterSchemaAtom,
  filterSchemaErrorAtom,
  projectEventsAtom,
} from './filter-schema.atoms'

// Event Row

const IdCell = ({
  href,
  label,
  title,
  className,
}: {
  href: string
  label: string
  title: string
  className?: string
}) => (
  <ProjectLink
    href={href}
    onClick={e => e.stopPropagation()}
    // underline-offset-2, not the usual 4: the truncating caller clips at the content box, and
    // on a text-xs line box an offset-4 underline lands past the bottom edge and never renders.
    className={cn('text-xs font-mono text-link hover:underline underline-offset-2', className)}
    title={title}
    translate="no"
  >
    {label}
  </ProjectLink>
)

// sortedField is the sorted property when Location and Platform don't show it: the row adds a cell for it. The page's
// dates and bots are for what an open row leads to. Memoized, so Load more's spinner doesn't redraw every row already
// listed; `now` redraws it on the page's clock.
export const EventRow = memo(function EventRow({
  event,
  sortedField,
  now,
  range,
  includeBots = false,
}: {
  event: ActivityEvent
  sortedField?: { property: string; numeric: boolean }
  now?: number
  range?: TimeRange
  includeBots?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  // getSeriesColor reads the palette App swaps on a theme change, which no prop carries.
  useAtomValue(themeRevisionAtom)
  const d = tsToDate(event.occurTime)
  const autoProps = structToEntries(event.autoProperties)
  const customProps = structToEntries(event.customProperties)
  const inlineResult = resolveInlineProps(event.kind, event.customProperties, event.autoProperties)
  const hasMore = autoProps.length > 0 || customProps.length > 3
  const colors = getSeriesColor(event.kind)
  const os = structGet(event.autoProperties, '$os')
  const osVersion = structGet(event.autoProperties, '$osVersion')
  const browser = structGet(event.autoProperties, '$browser')
  const browserVersion = structGet(event.autoProperties, '$browserVersion')
  const device = deviceModelOf(event.autoProperties)
  const platform = platformOf(event.autoProperties)
  const bot = botOf(event.autoProperties)
  const city = structGet(event.autoProperties, '$city')
  const country = structGet(event.autoProperties, '$country')
  const region = structGet(event.autoProperties, '$region')
  const { distinctId } = event
  const profileBase = `/profiles/${encodeURIComponent(distinctId)}`
  const sortedValue = sortedField && structGet(event.autoProperties, sortedField.property)
  // A card's "+N more" opens the row, which lists everything.
  const expand = () => setExpanded(true)

  return (
    <>
      <tr
        className={cn(
          'group border-b border-border/50 transition-colors',
          hasMore && 'cursor-pointer hover:bg-muted/40',
        )}
        onClick={() => hasMore && setExpanded(!expanded)}
      >
        <td className="py-2.5 pr-2 text-xs text-muted-foreground tabular-nums whitespace-nowrap align-middle">
          {d && <HoverSwap primary={formatRelative(d, now)} secondary={formatDateTime(d)} />}
        </td>
        <td className="py-2.5 pr-2 align-middle">
          <Badge
            translate="no"
            variant="secondary"
            className="text-xs font-medium px-2 py-0.5"
            style={{ backgroundColor: colors.fill, color: seriesInk(colors) }}
          >
            {event.kind}
          </Badge>
        </td>
        <td className="pt-[0.8rem] pb-[0.45rem] pr-2 text-xs text-muted-foreground align-middle">
          {city || country ? (
            <LocationLabel city={city} region={region} country={country} flagSize={16} />
          ) : (
            <div className="truncate">–</div>
          )}
        </td>
        <td className="pt-[0.8rem] pb-[0.45rem] pr-2 text-xs text-muted-foreground align-middle">
          {event.kind === CRAWLER_REQUEST_EVENT ? (
            <CrawlerLabel crawler={crawlerOf(event.autoProperties)} />
          ) : (
            <PlatformLabel
              browser={browser}
              browserVersion={browserVersion}
              os={os}
              osVersion={osVersion}
              device={device}
              platform={platform}
              bot={bot}
              iconSize={14}
            />
          )}
        </td>
        {sortedField && (
          <td
            className={cn(
              'py-2.5 pr-2 text-xs align-middle',
              sortedField.numeric ? 'text-right tabular-nums' : 'text-muted-foreground',
            )}
          >
            <div translate="no" title={sortedValue || undefined} className="truncate">
              {sortedValue || '–'}
            </div>
          </td>
        )}
        <td className="py-2.5 pr-2 align-middle">
          <InlineEventProps {...inlineResult} />
        </td>
        <td className="py-2.5 pr-2 align-middle overflow-hidden">
          <div className="flex items-center justify-end">
            <IdCell
              href={`${profileBase}/events`}
              label={distinctId}
              title={isCookielessId(distinctId) ? t`${distinctId} · Cookieless visitor` : distinctId}
              className="truncate min-w-0"
            />
            {event.sessionId && (
              <>
                <span className="shrink-0 text-muted-foreground/40"> / </span>
                <IdCell
                  href={`${profileBase}/sessions/${encodeURIComponent(event.sessionId)}/journey`}
                  label={event.sessionId.slice(0, 8)}
                  title={event.sessionId}
                  className="shrink-0"
                />
              </>
            )}
          </div>
        </td>
        <td className="py-2.5 align-middle text-right">
          <div className="flex items-center justify-end gap-1">
            <EventPeek event={event} onExpand={expand} />
            {hasMore &&
              (expanded ? (
                <ChevronDown className="inline w-3.5 h-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="inline w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
              ))}
          </div>
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={sortedField ? 8 : 7} className="pb-3 pt-1">
            {/* As wide as what is in view of the table, and there while the table scrolls sideways. */}
            <div className="sticky left-0 w-[100cqw]">
              <EventDetails
                event={event}
                actions={<EventActions event={event} range={range} includeBots={includeBots} place="events" />}
              />
            </div>
          </td>
        </tr>
      )}
    </>
  )
})

const SKELETON_BLOCKS = [
  'h-3 w-12',
  'h-5 w-24 rounded-full',
  'h-3 w-20',
  'h-3 w-28',
  'h-3 w-48',
  'mr-2 ml-auto h-3 w-32',
]

// Main Component

const EventExplorer = () => {
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const activityRPC = useAtomValue(activityRPCAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  const projectEvents = useAtomValue(projectEventsAtom)
  const fetchSchema = useSetAtom(fetchFilterSchemaAtom)
  const initialFilterState = useMemo(() => readFilterQueryParams(), [])
  const [kept, keep] = useKeptPage<{ userFilter: string; timeRange: TimeRange | undefined }>()
  useEffect(() => {
    if (initialFilterState.parseWarning) {
      toast.warning(initialFilterState.parseWarning, { id: 'filter-parse-warning' })
    }
  }, []) // Fire on mount; explicit toast id dedupes the StrictMode double-call in dev.

  // Applied filter state (drives API calls)
  const eventFilters = useEventFilters(initialFilterState.eventFilters)
  const [userFilter, setUserFilter] = useState(kept?.userFilter ?? '')
  const [timeRange, setTimeRange] = useState<TimeRange | undefined>(() =>
    kept ? refreshTimeRange(kept.timeRange) : (initialFilterState.timeRange ?? defaultRange()),
  )
  const [includeBots, setIncludeBots] = useIncludeBots()
  const { propFilters, addFilter, updateFilter, removeFilter } = useFilterState(initialFilterState.propFilters)
  // The list's one sort (see _sort.ts), restored from the link. Time pages on the server's tokens; any other
  // sort arrives whole, as its top SORTED_EVENTS_LIMIT, and pages here.
  const [sort, setSort] = useState(initialFilterState.eventSort ?? DEFAULT_EVENT_SORT)
  const timeSort = isTimeSort(sort)
  const sortedProperty = sort.key.kind === 'property' ? sort.key.property : undefined
  // A sort by a bot-only property, like a filter on one, would list nothing with bots hidden.
  const botsForced =
    isCrawlerId(userFilter) ||
    readsBotOnlyData(
      eventFilters.entries.map(entry => entry.kind),
      [...propFilters, ...eventFilters.entries.flatMap(entry => entry.filters)],
      [sortedProperty],
    )
  const requestBots = includeBots || botsForced
  const { schema: globalSchema, schemaError: globalSchemaError } = useGlobalFilterSchema({
    baseSchema: schema,
    baseSchemaError: schemaError,
    selectedEventKinds: eventFilters.entries.map(e => e.kind),
  })

  const request = useMemo(
    () => ({
      distinctId: userFilter || undefined,
      propertyFilters: toProtoFilters(propFilters),
      events: toProtoEventFilters(eventFilters.entries),
      ...eventSortRequest(sort),
      includeBots: requestBots,
    }),
    [userFilter, propFilters, eventFilters.entries, sort, requestBots],
  )
  // A preset by its name, since its window moves with the clock.
  const query = stringifyQueryKey({ projectId: project?.id, range: timeRange?.label ?? timeRange, request })
  const {
    rows: events,
    isCurrent,
    dates,
    nextToken,
    lastUpdated,
    setAnswer,
  } = useLastAnswer<ActivityEvent>('events', query)
  // How many of a sorted list's events show; Load more adds a page of them without asking again.
  const [shown, setShown] = useState(EVENT_PAGE_SIZE)
  const [loading, setLoading] = useState(true)
  // The failed request's page token rides along: Retry must repeat the one that failed, not whichever nextToken
  // survived it.
  const [error, setError] = useState<{ message: string; pageToken: string; retryToken: string } | null>(null)
  const lastUpdatedLabel = useRelativeTime(lastUpdated)
  const now = useNow()

  // The window the last request was issued with. A fresh load re-resolves it; "Load more" reuses it,
  // so every page of a result set is fetched against the window its cursor was issued from.
  const queryRangeRef = useRef(timeRange)
  const requestRef = useRef(0)

  const bar = useStickyBar()

  // Fetch schema on project load
  useEffect(() => {
    if (project) fetchSchema()
  }, [project, fetchSchema])

  // A preset stays out of the address: its window moves with the clock, and written as times it would stop.
  const fixedRange = timeRange?.label ? undefined : timeRange
  useEffect(() => {
    writeFilterQueryParams(eventFilters.entries, propFilters, { eventSort: sort, timeRange: fixedRange })
  }, [eventFilters.entries, propFilters, sort, fixedRange])
  useEffect(() => keep({ userFilter, timeRange }))
  const isDefaultRange = timeRange?.label === defaultRange().label

  const fetchEvents = useCallback(
    async (pageToken = '') => {
      const range = pageToken ? queryRangeRef.current : refreshTimeRange(timeRange, { exactEnd: true })
      // A preset resolves again here, so This month can outgrow a sort's cap with the page open. A sort that range
      // is too wide for drops back to newest first before anything is sent, and the change asks again.
      const fitted = clampEventSort(sort, range)
      if (fitted !== sort) {
        // Whatever is still in flight was asked under the old sort.
        requestRef.current++
        setSort(fitted)
        return
      }
      setLoading(true)
      setError(null)
      const seq = ++requestRef.current
      try {
        queryRangeRef.current = range
        const resp = await activityRPC.getEventExplorer(
          {
            ...request,
            timeRange: toProtoTimeRange(range),
            pageSize: timeSort ? EVENT_PAGE_SIZE : SORTED_EVENTS_LIMIT,
            pageToken,
          },
          { headers },
        )
        // A filter or toggle change re-issues while the previous request is in flight, and there is
        // no next poll here to correct a stale answer that lands last.
        if (seq !== requestRef.current) return
        // Only time pages on tokens: the server sends none for any other sort, and the rule refuses one back.
        const nextToken = timeSort ? resp.nextPageToken : ''
        if (pageToken) {
          setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...resp.events], nextToken })
        } else {
          setShown(EVENT_PAGE_SIZE)
          // Only a fresh load restamps `updated`. "Load more" appends older rows below rows still fetched
          // at the original time, so bumping it there would overstate how current the list is.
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
        console.error('Event explorer failed:', err)
        const fallback = pageToken ? t`Failed to load more events` : t`Failed to load events`
        // A refused page token is refused again, so Retry starts from the top.
        const retryToken = errorReason(err) === 'INVALID_PAGE_TOKEN' ? '' : pageToken
        setError({ message: rpcErrorMessage(err, fallback), pageToken, retryToken })
      } finally {
        if (seq === requestRef.current) setLoading(false)
      }
    },
    [activityRPC, headers, request, query, timeRange, sort, timeSort, setAnswer],
  )

  useEffect(() => {
    if (project) fetchEvents()
  }, [project, fetchEvents])

  // Refetches page one and drops any pages loaded via "Load more": the same reset the Retry buttons do.
  // trackFeature sits here rather than in fetchEvents() because that also runs on mount and on every
  // filter change; only this handler is a deliberate click. Named explicitly since an icon-only
  // button autocaptures as tag `svg` with no text.
  const handleRefresh = () => {
    trackFeature({ featureId: 'events.refresh', featureName: 'Refresh events' })
    fetchEvents()
  }

  // Under a sort other than time the whole list is already here, so Load more only shows more of it, and
  // the end line says when the server's limit cut it short.
  const listed = events ?? []
  const visible = timeSort ? listed : listed.slice(0, shown)
  const canLoadMore = timeSort ? nextToken !== '' : shown < listed.length
  const sortedListCut = !timeSort && shown >= listed.length && listed.length >= SORTED_EVENTS_LIMIT
  const loadMore = () => {
    if (timeSort) fetchEvents(nextToken)
    else setShown(n => n + EVENT_PAGE_SIZE)
  }

  // Sorting: the headers, the chip and + Filter all change the sort through here.
  const handleSort = (next: EventSort) => {
    if (sameEventSort(next, sort)) return
    trackFeature({ featureId: 'events.sort', featureName: 'Sort events' })
    setSort(next)
  }

  // A sort the new range is too wide for drops back to newest first, so the list never asks for one.
  const handleRangeChange = (range: TimeRange | undefined) => {
    setTimeRange(range)
    setSort(current => clampEventSort(current, range))
  }

  // + Filter offers a sort only where toEventSort makes one, so it never asks for a sort the server refuses, and
  // greys out one the range is too wide for.
  const filterSort: FilterBuilderSort = {
    activity: [],
    canSortProperty: (property, source) => toEventSort({ kind: 'property', property, source }, 'asc') !== undefined,
    // The range as the next request will resolve it, so This month greys these out once it outgrows the cap.
    sortDisabledReason: property => sortRangeReason(property, refreshTimeRange(timeRange, { exactEnd: true })),
    onSort: (target, direction) => {
      const next = toEventSort(target, direction)
      if (next) handleSort(next)
    },
  }

  // The base schema, not the global one: that drops a property when the selected kinds change.
  const sortKind = eventSortValueKind(sort, schema)
  const sortedColumn = sortedTableColumn(sort)
  const columnHeader = (column: EventSortColumn) => ({
    direction: sortedColumn === column ? sort.direction : undefined,
    onClick: () => handleSort(columnHeaderSort(sort, column)),
  })
  // Location and Platform show several fields, so each sorts only while one of its own is the sort.
  const fieldsHeader = (column: 'location' | 'platform') => {
    if (sortedColumn !== column) return { direction: undefined, onClick: undefined }
    return { direction: sort.direction, onClick: () => handleSort(flipEventSort(sort)) }
  }
  // Any other sorted field gets a column of its own after Platform, while the sort lasts. Held across renders: a new
  // object each time would redraw every memoized row.
  const sortedField = useMemo(
    () =>
      sortedColumn === 'added' && sort.key.kind === 'property'
        ? { property: sort.key.property, numeric: sortKind === 'number' }
        : undefined,
    [sortedColumn, sort.key, sortKind],
  )

  // Insights can't ask for one person's events.
  const chartLink = userFilter
    ? undefined
    : eventListChartHref({
        entries: eventFilters.entries,
        propFilters,
        range: dates ?? timeRange,
        includeBots,
        projectEvents,
        listed: isCurrent ? events : null,
      })

  const cap = formatCount(SORTED_EVENTS_LIMIT)
  if (!project) return <NoProject title={t`Events`} icon={List} />

  return (
    <Page title={t`Events`} description={sectionDescription('events')}>
      {/* Filter bar */}
      <div
        ref={bar.watch}
        data-lost-on-reload={userFilter !== '' || !(fixedRange || isDefaultRange) || undefined}
        className={cn(
          'sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter pt-4 pb-3 space-y-2 border-b border-border/50',
          !bar.sticks && 'static',
        )}
      >
        <div className="flex items-center gap-2 flex-wrap">
          {/* The server finds visits only within dates. */}
          <DateRangePicker
            value={timeRange}
            onChange={handleRangeChange}
            allowUnset={!propFilters.some(picksVisits)}
          />
          {/* Sits in the sticky bar, not the page header, so it stays reachable once you scroll. The
              ml-4 keeps the icon off the picker chip: butted straight against it, it reads as one of
              the chip's own controls rather than an action on the table. The timestamp is the only
              confirmation a refresh returning no new rows can give: it resets to "just now" when
              nothing else on screen changes. */}
          <div className="ml-4 flex items-center gap-2 text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleRefresh}
              disabled={loading}
              aria-label={t`Refresh events`}
              className="text-muted-foreground"
            >
              {loading && events ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            </Button>
            {lastUpdated && (
              <HoverSwap primary={t`Updated ${lastUpdatedLabel}`} secondary={formatDateTime(lastUpdated)} />
            )}
            {error && !error.pageToken && listed.length > 0 && (
              <LoadError message={error.message} retry={() => fetchEvents()} />
            )}
          </div>
        </div>
        <EventFilterBar
          filtersAtom={eventFilters.filtersAtom}
          events={schema?.events}
          schema={schema}
          schemaError={schemaError}
          maxEvents={QUERY_LIMITS.explorerEvents}
          capReason={limitReached(eventFilters.entries.length, QUERY_LIMITS.explorerEvents, 'events')?.reason}
        />
        <div className="flex items-center gap-2 flex-wrap">
          {userFilter && (
            <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
              <span className="px-2 shrink-0 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
                <Trans>user</Trans>
              </span>
              <Popover>
                <PopoverTrigger
                  translate="no"
                  className="px-2 h-full min-w-0 flex items-center font-mono hover:bg-muted/40 transition-colors"
                >
                  <span className="truncate" title={userFilter}>
                    {userFilter}
                  </span>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 p-2">
                  <input
                    defaultValue={userFilter}
                    placeholder={t`User ID`}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !isComposing(e)) {
                        const v = (e.target as HTMLInputElement).value.trim()
                        if (v) setUserFilter(v)
                      }
                    }}
                    className="w-full h-7 px-2 text-xs font-mono rounded-md border border-input bg-background outline-none focus:ring-1 focus:ring-ring"
                    autoFocus
                  />
                </PopoverContent>
              </Popover>
              <button
                type="button"
                onClick={() => setUserFilter('')}
                className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {propFilters.map((f, i) => (
            <FilterChip key={i} filter={f} onRemove={() => removeFilter(i)} onUpdate={next => updateFilter(i, next)} />
          ))}
          {!sameEventSort(sort, DEFAULT_EVENT_SORT) && (
            <SortChip
              label={eventSortLabel(sort)}
              mono={sort.key.kind === 'property'}
              direction={sort.direction}
              valueKind={sortKind}
              onFlip={() => handleSort(flipEventSort(sort))}
              onRemove={() => handleSort(DEFAULT_EVENT_SORT)}
            />
          )}
          <FilterBuilder
            schema={globalSchema}
            schemaError={globalSchemaError}
            onAdd={addFilter}
            onUserIdSet={userFilter ? undefined : setUserFilter}
            sort={filterSort}
            disabled={limitReached(propFilters.length, QUERY_LIMITS.explorerFilters, 'filters')}
          />
          <IncludeBotsToggle includeBots={includeBots} forced={botsForced} onChange={setIncludeBots} />
          <div className="ml-auto flex items-center gap-4">
            {/* Holds its room before there are any, or on a phone the link would drop a line once they come. */}
            <span className={cn('text-xs text-muted-foreground tabular-nums', visible.length === 0 && 'invisible')}>
              {plural(visible.length || EVENT_PAGE_SIZE, { one: '# event', other: '# events' })}
            </span>
            <OnwardLink
              href={chartLink}
              onClick={() =>
                trackFeature({ featureId: 'events.open_insights', featureName: 'Open events in Insights' })
              }
            >
              <Trans>Open in Insights</Trans>
            </OnwardLink>
          </div>
        </div>
      </div>

      {/* Results */}
      {error && listed.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16">
          <AlertCircle className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">{error.message}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchEvents()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : !events || events.length > 0 ? (
        <>
          {/* Only clip keeps overflow-y visible for the sticky header; below xl, reach beats sticking. */}
          <div className="@container overflow-x-auto xl:overflow-x-clip" data-fits-paper>
            <table className="w-full min-w-[960px] table-fixed">
              <thead
                className={cn('static z-9 bg-background xl:sticky', !bar.sticks && 'z-10')}
                style={{ top: bar.below }}
              >
                <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  <SortHeader label={t`Time`} {...columnHeader('time')} className="pr-2 w-24" />
                  <SortHeader label={t`Event`} {...columnHeader('event')} className="pr-2 w-44" />
                  <SortHeader label={t`Location`} {...fieldsHeader('location')} className="pr-2 w-32" />
                  <SortHeader label={t`Platform`} {...fieldsHeader('platform')} className="pr-2 w-44" />
                  {sortedField && (
                    <SortHeader
                      label={
                        <span
                          translate="no"
                          title={sortedField.property}
                          className="inline-block max-w-32 truncate align-bottom font-mono normal-case tracking-normal"
                        >
                          {sortedField.property}
                        </span>
                      }
                      direction={sort.direction}
                      onClick={() => handleSort(flipEventSort(sort))}
                      align={sortedField.numeric ? 'right' : 'left'}
                      className="pr-2 w-40"
                    />
                  )}
                  <th className="py-2 pr-2 text-left font-medium">
                    <Trans>Properties</Trans>
                  </th>
                  <th className="py-2 pr-2 text-right font-medium w-36">
                    <Trans>User / Session</Trans>
                  </th>
                  <th className="w-11" />
                </tr>
              </thead>
              {!events && (
                <SkeletonRows
                  className="h-10.75"
                  blocks={sortedField ? SKELETON_BLOCKS.toSpliced(4, 0, 'h-3 w-24') : SKELETON_BLOCKS}
                />
              )}
              <tbody>
                {visible.map(event => (
                  <EventRow
                    key={event.eventId}
                    event={event}
                    sortedField={sortedField}
                    now={now}
                    range={dates ?? timeRange}
                    includeBots={includeBots}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {error?.pageToken && (
            <LoadError
              className="mt-4 mb-2 justify-center"
              message={error.message}
              retry={() => fetchEvents(error.retryToken)}
            />
          )}

          {!error && canLoadMore && (
            <div className="mt-4 mb-8">
              <Button variant="outline" size="sm" className="w-full" onClick={loadMore} disabled={loading}>
                {loading ? <Loader2 className="animate-spin" /> : t`Load more events`}
              </Button>
            </div>
          )}

          {!error && sortedListCut && (
            <p className="mt-4 mb-8 text-center text-xs text-muted-foreground">
              {t`Sorted lists stop at ${cap} events. Narrow the filters or the time range to see the rest.`}
            </p>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-16">
          <List className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">
            <Trans>No events found</Trans>
          </p>
          <p className="text-xs text-muted-foreground">
            <Trans>Try adjusting filters or check a different time range</Trans>
          </p>
        </div>
      )}
    </Page>
  )
}

export default EventExplorer
