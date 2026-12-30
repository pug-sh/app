import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ChevronDown, ChevronUp, Loader2, Radio, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import HoverSwap from '@/components/hover-swap'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import {
  activeSpan,
  countKinds,
  countryBreakdown,
  dedupeVisitors,
  describeEvent,
  deviceBreakdown,
  EMPTY_JOURNEY,
  eventIdentity,
  formatDuration,
  LIVE_WINDOW_MS,
  resolveDeviceType,
  sessionStats,
} from '@/components/live-map/live-visitors'
import LiveVisitorMap from '@/components/live-map/visitor-map'
import NoProject from '@/components/no-project'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { formatRelative } from '@/hooks/use-relative-time'
import { deviceModelOf } from '@/lib/auto-properties'
import { getSeriesColor } from '@/lib/event-colors'
import { structGet } from '@/lib/struct'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import LiveFilterBar, { type DeviceFilter, WindowToggle } from './live-filter-bar'
import { useLiveEvents } from './use-live-events'
import VisitorRow, { VisitorRowSkeletons } from './visitor-row'

const LIVE_MAP_VIEWPORT_PADDING = {
  left: 16,
  right: 16,
  top: 76,
  bottom: 16,
}

const MINIMIZED_ROWS = 3

// A row and the gap under it.
const ROW_REM = 4.375
const ROW_STEP = 20

// Pings as a refresh lands and then rests: one that never stops keeps the GPU at work for as long as the page is open.
const LiveDot = ({ refreshed }: { refreshed?: number }) => (
  <span className="relative flex size-2">
    <span
      key={refreshed}
      className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 [animation-iteration-count:3]"
    />
    <span className="relative inline-flex size-2 rounded-full bg-success" />
  </span>
)

// Built once per poll rather than per keystroke: this resolves an identity and an event headline,
// which is dozens of property lookups per visitor, and the search box is not debounced.
const searchHaystack = (visitor: ActivityEvent) => {
  const auto = visitor.autoProperties
  const { kind, detail } = describeEvent(visitor)
  // The full distinct id as well as the label the row shows, so a pasted id still finds its visitor.
  return [
    eventIdentity(visitor).label,
    visitor.distinctId,
    kind,
    detail,
    structGet(auto, '$city'),
    structGet(auto, '$region'),
    structGet(auto, '$country'),
    deviceModelOf(auto),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

const LiveVisitorsPage = () => {
  const project = useAtomValue(activeProjectAtom)
  const { events, loading, error, lastUpdated, windowMs, setWindowMs, arrivals, reload, includeBots, setIncludeBots } =
    useLiveEvents()

  const [selectedDistinctId, setSelectedDistinctId] = useState<string | null>(null)
  // Minimized by default: the map is the page, the panel is the readout on top of it.
  const [collapsed, setCollapsed] = useState(true)
  // The map's popover places itself around this panel rather than under it.
  const panelRef = useRef<HTMLElement>(null)
  const [rowHovered, setRowHovered] = useState<string | null>(null)
  const [mapHovered, setMapHovered] = useState<string | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [moreBelow, setMoreBelow] = useState(false)
  // How many rows are drawn. A busy site has hundreds, so the rest wait until the list is scrolled near them.
  const [drawn, setDrawn] = useState(ROW_STEP)

  // Filters
  const [selectedKinds, setSelectedKinds] = useState<ReadonlySet<string>>(() => new Set())
  const [device, setDevice] = useState<DeviceFilter>('all')
  const [country, setCountry] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const allVisitors = useMemo(() => dedupeVisitors(events), [events])
  // Only ever needed for one visitor at a time, so resolve it on demand rather than grouping the
  // whole feed into per-visitor arrays each poll.
  const journeyFor = useCallback((distinctId: string) => events.filter(e => e.distinctId === distinctId), [events])
  const selectedJourney = useMemo(
    () => (selectedDistinctId ? journeyFor(selectedDistinctId) : EMPTY_JOURNEY),
    [journeyFor, selectedDistinctId],
  )
  const spans = useMemo(
    () => new Map(Array.from(sessionStats(events), ([distinctId, stat]) => [distinctId, activeSpan(stat)])),
    [events],
  )
  const kindCounts = useMemo(() => countKinds(allVisitors), [allVisitors])
  const countries = useMemo(() => countryBreakdown(allVisitors), [allVisitors])
  const devices = useMemo(() => deviceBreakdown(allVisitors), [allVisitors])

  const haystacks = useMemo(() => new Map(allVisitors.map(v => [v.distinctId, searchHaystack(v)])), [allVisitors])

  const query = search.trim().toLowerCase()
  const filtered = useMemo(() => {
    return allVisitors.filter(v => {
      if (selectedKinds.size > 0 && !selectedKinds.has(v.kind || 'event')) return false
      const auto = v.autoProperties
      if (device !== 'all' && resolveDeviceType(auto) !== device) return false
      if (country && structGet(auto, '$country')?.toUpperCase() !== country.toUpperCase()) return false
      if (query && !haystacks.get(v.distinctId)?.includes(query)) return false
      return true
    })
  }, [allVisitors, haystacks, selectedKinds, device, country, query])

  const hasActiveFilters = selectedKinds.size > 0 || device !== 'all' || country !== null || query !== ''

  const syncScroll = useCallback(() => {
    const list = listRef.current
    setMoreBelow(!!list && list.scrollHeight - list.scrollTop - list.clientHeight > 8)
    if (!list) return setDrawn(ROW_STEP)
    const seen = ((list.scrollTop + list.clientHeight) / (list.scrollHeight || 1)) * filtered.length
    // Never fewer than before: the map's pointer sends the list up and down, and each trip would draw them again.
    setDrawn(prev => Math.max(prev, (Math.ceil(seen / ROW_STEP) + 1) * ROW_STEP))
  }, [filtered.length])
  // Coalesced to a frame: the raw handler fires far faster than paint, and it reads layout.
  const scrollFrame = useRef(0)
  const onListScroll = useCallback(() => {
    if (scrollFrame.current) return
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0
      syncScroll()
    })
  }, [syncScroll])
  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), [])
  // The deps catch content changes; the observer catches the box itself: the cap swapping at md,
  // and on a short viewport the browser's chrome moving 100dvh.
  useEffect(() => {
    syncScroll()
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(syncScroll)
    observer.observe(list)
    return () => observer.disconnect()
  }, [syncScroll, collapsed, selectedDistinctId])

  const clearAll = () => {
    setSelectedKinds(new Set())
    setDevice('all')
    setCountry(null)
    setSearch('')
  }

  const toggleKind = (kind: string) =>
    setSelectedKinds(prev => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })

  // Selection persists across polls. Snapshot the last-seen event so the focus bar can keep
  // showing a visitor that has since dropped out of the window.
  const selectedVisitor = useMemo(
    () => allVisitors.find(v => v.distinctId === selectedDistinctId) ?? null,
    [allVisitors, selectedDistinctId],
  )
  const selectedSnapshot = useRef<{ kind: string; detail: string } | null>(null)
  useEffect(() => {
    if (selectedVisitor) selectedSnapshot.current = describeEvent(selectedVisitor)
  }, [selectedVisitor])
  const selectedLeft = selectedDistinctId !== null && !selectedVisitor

  // Minimized, the panel peeks at the top of the feed: whoever is pinned, then the most recent
  // activity. Not the hovered marker: that already opens the popover, and following it would strobe.
  // The pin leads even when the filters exclude it, the same way the focus bar outlives the window.
  const minimizedVisitors = useMemo(() => {
    const rest = filtered.filter(v => v.distinctId !== selectedVisitor?.distinctId)
    if (selectedVisitor) return [selectedVisitor, ...rest].slice(0, MINIMIZED_ROWS)
    return rest.slice(0, MINIMIZED_ROWS)
  }, [filtered, selectedVisitor])

  // The hovered marker's row scrolls into view, so it has to be there. The picked one keeps its open details.
  const neededAt = filtered.findLastIndex(v => v.distinctId === mapHovered || v.distinctId === selectedDistinctId)
  const rows = filtered.slice(0, Math.max(drawn, neededAt + 1))

  const select = useCallback((id: string) => setSelectedDistinctId(prev => (prev === id ? null : id)), [])

  if (!project) return <NoProject title={t`Live`} icon={Radio} />

  const total = allVisitors.length
  const updatedAgo = lastUpdated ? formatRelative(lastUpdated) : ''
  const focus = selectedVisitor ? describeEvent(selectedVisitor) : selectedSnapshot.current
  const lastEvent = focus && (
    <span translate="no">
      <span className="font-medium text-foreground">{focus.kind}</span>
      {focus.detail && <span className="text-muted-foreground"> {focus.detail}</span>}
    </span>
  )
  const profileHref = (distinctId: string) => `/p/${project.id}/profiles/${encodeURIComponent(distinctId)}`
  const sessionHref = (distinctId: string, sessionId: string) =>
    `${profileHref(distinctId)}/sessions/${encodeURIComponent(sessionId)}/journey`

  // Nothing to list: either the window is genuinely quiet, or the filters ate it.
  const renderEmptyList = () => {
    if (allVisitors.length === 0) {
      const duration = formatDuration(windowMs)
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
          {includeBots ? (
            <Trans>No activity in the last {duration}.</Trans>
          ) : (
            <Trans>No activity in the last {duration} from real visitors.</Trans>
          )}
          {!includeBots && (
            <button type="button" onClick={() => setIncludeBots(true)} className="text-xs text-link hover:underline">
              <Trans>Include bots</Trans>
            </button>
          )}
        </div>
      )
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
        <Trans>No visitors match these filters.</Trans>
        <button type="button" onClick={clearAll} className="text-xs text-link hover:underline">
          <Trans>Clear filters</Trans>
        </button>
      </div>
    )
  }

  return (
    <>
      <span className="sr-only">
        <Trans>Live</Trans>
      </span>
      <div
        data-lost-on-reload={hasActiveFilters || windowMs !== LIVE_WINDOW_MS || undefined}
        className="absolute inset-0 overflow-hidden bg-muted/10"
      >
        {/* Never unmounted: gating it on the first response serialized the whole MapLibre load
            behind an RPC the basemap doesn't need. */}
        <LiveVisitorMap
          visitors={filtered}
          selectedDistinctId={selectedDistinctId}
          viewportPadding={LIVE_MAP_VIEWPORT_PADDING}
          onSelectVisitor={select}
          profileHref={profileHref}
          sessionHref={sessionHref}
          journeyFor={journeyFor}
          highlightedDistinctId={rowHovered}
          onHoverVisitor={setMapHovered}
          avoidRef={panelRef}
        />

        {/* The map is already up by now, so a first load that failed is an overlay on it. */}
        {!lastUpdated && error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/60 text-center backdrop-blur-sm">
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" onClick={reload}>
              <Trans>Retry</Trans>
            </Button>
            <div className="flex items-center gap-2">
              <IncludeBotsToggle includeBots={includeBots} onChange={setIncludeBots} />
              <WindowToggle windowMs={windowMs} onChange={setWindowMs} />
            </div>
          </div>
        )}

        {(lastUpdated || !error) && (
          <aside
            ref={panelRef}
            className="absolute bottom-4 left-4 z-10 flex max-h-[min(22rem,calc(100dvh-9rem))] w-[26rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl bg-background/80 shadow-lg ring-1 ring-border/40 backdrop-blur-md md:max-h-[min(34rem,calc(100dvh-9rem))]"
          >
            {/* Live count + freshness: the single source of "is this still ticking" */}
            <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
              <div className="flex shrink-0 items-center gap-2">
                <LiveDot refreshed={lastUpdated?.getTime()} />
                <span className="flex items-baseline gap-1.5">
                  {lastUpdated ? (
                    <span className="text-base tabular-nums text-foreground">{filtered.length}</span>
                  ) : (
                    <Skeleton className="h-3 w-4.5 bg-muted-foreground/15" />
                  )}
                  {hasActiveFilters && total !== filtered.length && (
                    <span className="text-xs tabular-nums text-faint">
                      <Trans>of {total}</Trans>
                    </span>
                  )}
                  {/* Minimized, the chips below take over this label's job, and say it better, since
                        "live now" and a 15m window disagree about what "now" means. */}
                  {!collapsed && (
                    <span className="text-sm text-muted-foreground">
                      <Trans>live now</Trans>
                    </span>
                  )}
                </span>
                {arrivals > 0 && <span className="text-xs font-medium text-positive tabular-nums">+{arrivals}</span>}
                {/* The window rides next to the count it qualifies: 33 is meaningless without it. */}
                {collapsed && (
                  <span className="shrink-0 pl-0.5">
                    <WindowToggle windowMs={windowMs} onChange={setWindowMs} />
                  </span>
                )}
              </div>
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                {loading && lastUpdated && <Loader2 className="size-3 shrink-0 animate-spin" />}
                {/* First thing to go: collapsed below md the window toggle needs the room, and the
                    pinging dot still says the feed is ticking. */}
                {lastUpdated && (
                  <span className={cn('truncate', collapsed && 'hidden md:inline')}>
                    <HoverSwap
                      primary={t({ message: `Updated ${updatedAgo}`, context: 'where there is little room' })}
                      secondary={formatDateTime(lastUpdated)}
                    />
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCollapsed(c => !c)}
                  aria-label={collapsed ? t`Expand panel` : t`Collapse panel`}
                  className="shrink-0 text-faint hover:text-foreground"
                >
                  {collapsed ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                </button>
              </div>
            </div>

            {/* Journey withheld on purpose: a minimized panel that unfolds when one of its rows
                  happens to be the pinned one isn't minimized. Dropped entirely below md, where the
                  peek covers the map it annotates; collapsed there is the header alone. */}
            {collapsed && minimizedVisitors.length > 0 && (
              <ul className="hidden space-y-0.5 px-2 pb-2 md:block">
                {minimizedVisitors.map(visitor => (
                  <VisitorRow
                    key={visitor.distinctId}
                    visitor={visitor}
                    journey={EMPTY_JOURNEY}
                    span={spans.get(visitor.distinctId)}
                    selected={visitor.distinctId === selectedDistinctId}
                    highlighted={visitor.distinctId === mapHovered}
                    onSelect={select}
                    onHover={setRowHovered}
                  />
                ))}
              </ul>
            )}

            {!collapsed && (
              <>
                <LiveFilterBar
                  windowMs={windowMs}
                  onWindowChange={setWindowMs}
                  search={search}
                  onSearchChange={setSearch}
                  kinds={kindCounts}
                  selectedKinds={selectedKinds}
                  onToggleKind={toggleKind}
                  onClearKinds={() => setSelectedKinds(new Set())}
                  device={device}
                  onDeviceChange={setDevice}
                  devices={devices}
                  countries={countries}
                  selectedCountry={country}
                  onCountryChange={setCountry}
                  includeBots={includeBots}
                  onIncludeBotsChange={setIncludeBots}
                  hasActiveFilters={hasActiveFilters}
                  onClearAll={clearAll}
                />

                {selectedDistinctId && focus && (
                  <div className="flex items-center justify-between gap-2 border-b border-border/30 bg-primary/5 px-4 py-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: getSeriesColor(focus.kind).dot }}
                      />
                      <span className="truncate">
                        {selectedLeft ? (
                          <Trans>Left · last did {lastEvent}</Trans>
                        ) : (
                          <Trans>Focused on {lastEvent}</Trans>
                        )}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDistinctId(null)}
                      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" /> <Trans>Reset</Trans>
                    </button>
                  </div>
                )}

                {lastUpdated && filtered.length === 0 && renderEmptyList()}

                {filtered.length > 0 && (
                  <>
                    {/* The ul has to stay the flex child: a wrapper broke the min-h-0/flex-1 chain
                        and collapsed it. */}
                    <ul
                      ref={listRef}
                      onScroll={onListScroll}
                      className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2"
                    >
                      {rows.map(visitor => (
                        <VisitorRow
                          key={visitor.distinctId}
                          visitor={visitor}
                          journey={visitor.distinctId === selectedDistinctId ? selectedJourney : EMPTY_JOURNEY}
                          span={spans.get(visitor.distinctId)}
                          selected={visitor.distinctId === selectedDistinctId}
                          highlighted={visitor.distinctId === mapHovered}
                          onSelect={select}
                          onHover={setRowHovered}
                        />
                      ))}
                      {rows.length < filtered.length && (
                        <li aria-hidden style={{ height: `${(filtered.length - rows.length) * ROW_REM}rem` }} />
                      )}
                    </ul>
                    {/* Zero-height anchor so the fade lands over the last rows without taking part
                        in the flex sizing above it. */}
                    <div className="relative h-0 shrink-0">
                      {moreBelow && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-background/90 to-transparent" />
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {!lastUpdated && (
              <div className={collapsed ? 'hidden px-2 pb-2 md:block' : 'p-2'}>
                <VisitorRowSkeletons rows={MINIMIZED_ROWS} />
              </div>
            )}

            {/* Outside the collapse: a minimized panel still has to say the feed stopped. */}
            {error && <div className="border-t border-border/30 px-4 py-2 text-xs text-negative">{error}</div>}
          </aside>
        )}
      </div>
    </>
  )
}

export default LiveVisitorsPage
