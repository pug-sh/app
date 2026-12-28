import type { ErrorEvent, Map as MapLibreMap, PaddingOptions } from 'maplibre-gl'
import {
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { buildBasemapStyle } from '@/components/live-map/basemap'
import { EMPTY_JOURNEY } from '@/components/live-map/live-visitors'
import { MapMarkers } from '@/components/live-map/map-markers'
import { ClusterPopover, POPOVER_SURFACE, VisitorPopover } from '@/components/live-map/map-popover'
import { clusterSize, MARKER_SIZE } from '@/components/live-map/marker-views'
import { buildGroups, entryId, groupsToEntries, groupsToPoints, type MapEntry } from '@/components/live-map/markers'
import { type Placement, type Rect, resolvePlacement } from '@/components/live-map/popover-placement'
import { DECLUSTER_ZOOM, displayPos, scatterCellDeg } from '@/components/live-map/scatter'
import { MapUnavailable } from '@/components/map-unavailable'
import { useMaplibreMap, useMapTheme } from '@/hooks/use-maplibre-map'
import { INITIAL_VIEW_BOUNDS } from '@/lib/maplibre'
import './visitor-map.css'

type Props = {
  visitors: ActivityEvent[]
  selectedDistinctId?: string | null
  onSelectVisitor?: (distinctId: string) => void
  profileHref?: (distinctId: string) => string
  sessionHref?: (distinctId: string, sessionId: string) => string
  journeyFor?: (distinctId: string) => ActivityEvent[]
  // The visitor under the panel's pointer; their marker gets a ring so the row can be found on the map.
  highlightedDistinctId?: string | null
  // Reports the marker under the pointer, so the panel can answer the same question in reverse.
  onHoverVisitor?: (distinctId: string | null) => void
  // Panel(s) floating over the map. The popover treats them as solid and steps out from under them.
  avoidRef?: RefObject<HTMLElement | null>
  viewportPadding?: PaddingOptions
}

const HOVER_IN_MS = 60
// Long enough to cross the gap between a face and its popover without the popover closing underneath
// the pointer, and to sweep across a fanned-out city without the popover strobing.
const HOVER_OUT_MS = 180
const ARROW_PX = 10

const toLocalRect = (target: DOMRect, container: DOMRect): Rect => ({
  x: target.left - container.left,
  y: target.top - container.top,
  width: target.width,
  height: target.height,
})

// The scale pivot: the popover's own point of contact with the marker.
const originFor = ({ side, arrow }: Placement) => {
  const along = arrow === null ? '50%' : `${Math.round(arrow)}px`
  if (side === 'top') return `${along} 100%`
  if (side === 'bottom') return `${along} 0%`
  return side === 'left' ? `100% ${along}` : `0% ${along}`
}

// Live, so a mid-session preference change is picked up without re-querying on every open and close.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

// Opening reads as the card unfolding from the face; closing is faster and shallower, since an exit
// that lingers reads as lag.
const growKeyframes = (direction: 'in' | 'out'): [Keyframe[], KeyframeAnimationOptions] => {
  const shy = { opacity: 0, transform: direction === 'in' ? 'scale(0.85)' : 'scale(0.94)' }
  const full = { opacity: 1, transform: 'scale(1)' }
  const frames = direction === 'in' ? [shy, full] : [full, shy]

  // Reduced motion keeps the fade (it's what tells you the popover changed subject) and drops the
  // travel.
  if (reducedMotion.matches) {
    for (const frame of frames) frame.transform = 'none'
  }

  return [
    frames,
    direction === 'in'
      ? { duration: 200, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', fill: 'backwards' }
      : { duration: 120, easing: 'ease-in', fill: 'forwards' },
  ]
}

const LiveVisitorMap = ({
  visitors,
  selectedDistinctId = null,
  onSelectVisitor,
  profileHref,
  sessionHref,
  journeyFor,
  highlightedDistinctId = null,
  onHoverVisitor,
  avoidRef,
  viewportPadding,
}: Props) => {
  const mapTheme = useMapTheme()
  // Zoom past DECLUSTER_ZOOM breaks crowded city groups into individual faces.
  const [declustered, setDeclustered] = useState(false)
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  // Resolve + group visitors once per data change; both projections below derive from this so the
  // expensive GeoIP/centroid grouping runs a single time per poll (not once per consumer).
  // The map takes them a moment after the panel, so its faces hold up neither the rows nor the letters of a search.
  const placed = useDeferredValue(visitors)
  const groups = useMemo(() => buildGroups(placed), [placed])

  // Coordinates for every visitor regardless of clustering, used to fly to a selection.
  const visitorIndex = useMemo(() => groupsToPoints(groups), [groups])

  const entries = useMemo(
    () => groupsToEntries(groups, { threshold: declustered ? Number.POSITIVE_INFINITY : 6 }),
    [groups, declustered],
  )

  const [style] = useState(() => buildBasemapStyle(mapTheme))
  // Nothing here waits for `ready`: visitors go on the map as soon as it exists, whether or not its tiles arrive.
  const { containerRef, mapRef, unavailable } = useMaplibreMap({
    style,
    // Applied before the style attaches, so the first tiles requested are already the framed ones.
    bounds: INITIAL_VIEW_BOUNDS,
    fitBoundsOptions: { padding: viewportPadding },
    minZoom: 1,
    maxZoom: 8,
    renderWorldCopies: false,
    dragRotate: false,
    pitchWithRotate: false,
    attributionControl: { compact: true },
  })

  const [map, setMap] = useState<MapLibreMap | null>(null)
  useEffect(() => setMap(mapRef.current), [mapRef])

  const selectedRef = useRef(selectedDistinctId)
  const onSelectRef = useRef(onSelectVisitor)
  const avoidRefRef = useRef(avoidRef)
  avoidRefRef.current = avoidRef
  const paddingRef = useRef(viewportPadding)
  paddingRef.current = viewportPadding
  // Set when the selection came from clicking a face on the map: the face is already visible and
  // under the pointer, so flying the viewport to it would only yank the map out from under the click.
  const suppressFlyRef = useRef(false)
  const flownToRef = useRef<string | null>(null)

  useEffect(() => {
    onSelectRef.current = onSelectVisitor
  }, [onSelectVisitor])

  // ── Popover subject ────────────────────────────────────────────────────────
  // Hover wins over the pinned selection, so peeking at a neighbour doesn't cost you your pin.

  const activeId = hoveredId ?? selectedDistinctId
  const activeEntry = useMemo(
    () => (activeId ? (entries.find(e => entryId(e) === activeId) ?? null) : null),
    [entries, activeId],
  )

  const lastPinnedRef = useRef<Extract<MapEntry, { type: 'visitor' }> | null>(null)
  useEffect(() => {
    if (activeEntry?.type === 'visitor' && activeEntry.distinctId === selectedDistinctId)
      lastPinnedRef.current = activeEntry
  }, [activeEntry, selectedDistinctId])

  // A pinned visitor who aged out keeps their popover, held where they were last seen. Absent from
  // visitorIndex is genuinely gone; absent from `entries` alone only means they're inside a cluster.
  // Gone from visitorIndex implies gone from `entries`, so `activeEntry` is already null here.
  // Holds the ref's own object: the effect below setStates on this, so it must keep its identity.
  const ghost = lastPinnedRef.current
  const pinnedGhost =
    ghost && !hoveredId && ghost.distinctId === selectedDistinctId && !visitorIndex.has(ghost.distinctId) ? ghost : null

  const popoverEntry = activeEntry ?? pinnedGhost

  // What's on screen outlives its subject by one exit animation, so it's held in state rather than
  // rendered straight off the derived value.
  const [rendered, setRendered] = useState(popoverEntry)
  const popoverEntryRef = useRef(rendered)
  popoverEntryRef.current = rendered
  const renderedId = rendered ? entryId(rendered) : null

  const journey = useMemo(() => {
    if (rendered?.type !== 'visitor' || !journeyFor) return EMPTY_JOURNEY
    return journeyFor(rendered.distinctId)
  }, [rendered, journeyFor])

  // ── Popover placement ──────────────────────────────────────────────────────

  const popoverRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const arrowRef = useRef<HTMLSpanElement>(null)

  // Written straight to the DOM rather than through state: `move` fires every frame of a pan and of
  // the 700ms flyTo, and re-rendering the popover's whole subtree per frame to move a box is waste.
  const place = useCallback(() => {
    const map = mapRef.current
    const wrapper = popoverRef.current
    const body = bodyRef.current
    const container = containerRef.current
    const entry = popoverEntryRef.current
    if (!map || !wrapper || !body || !container || !entry) return

    const [lng, lat] = displayPos(entry, scatterCellDeg(map.getZoom()))
    const point = map.project([lng, lat])
    const bounds = container.getBoundingClientRect()
    const avoid = avoidRefRef.current?.current
    // Measured up front and reused below: reading these again after the style writes would force a
    // synchronous reflow on every frame of a pan.
    const width = body.offsetWidth
    const height = body.offsetHeight
    const placement = resolvePlacement({
      anchor: { x: point.x, y: point.y },
      anchorRadius: entry.type === 'cluster' ? clusterSize(entry.count) / 2 : MARKER_SIZE / 2,
      popover: { width, height },
      container: { width: bounds.width, height: bounds.height },
      obstacles: avoid ? [toLocalRect(avoid.getBoundingClientRect(), bounds)] : [],
    })

    wrapper.style.transform = `translate3d(${Math.round(placement.x)}px, ${Math.round(placement.y)}px, 0)`

    const surface = surfaceRef.current
    if (surface) surface.style.transformOrigin = originFor(placement)

    const arrow = arrowRef.current
    if (!arrow) return
    if (placement.arrow === null) {
      arrow.style.display = 'none'
      return
    }
    arrow.style.display = ''
    const half = ARROW_PX / 2
    const along = `${Math.round(placement.arrow - half)}px`
    if (placement.side === 'top' || placement.side === 'bottom') {
      arrow.style.left = along
      arrow.style.top = placement.side === 'top' ? `${height - half}px` : `${-half}px`
      return
    }
    arrow.style.top = along
    arrow.style.left = placement.side === 'left' ? `${width - half}px` : `${-half}px`
  }, [mapRef, containerRef])

  // Before paint, so the popover never shows a frame at the container's top-left corner.
  useLayoutEffect(place, [place, rendered, journey])

  // Grow in from the marker on every change of subject, but not on a poll, which hands back a fresh
  // entry object for the same visitor. Layout effect so the opening frame is never painted at rest.
  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface || !renderedId || typeof surface.animate !== 'function') return
    surface.style.opacity = '0'
    const enter = surface.animate(...growKeyframes('in'))
    enter.onfinish = () => {
      surface.style.opacity = ''
    }
    return () => {
      enter.cancel()
      surface.style.opacity = ''
    }
  }, [renderedId])

  // Shrink back into it on the way out, holding the subject until the animation lands.
  useEffect(() => {
    if (popoverEntry) {
      setRendered(popoverEntry)
      return
    }
    const surface = surfaceRef.current
    if (!surface || typeof surface.animate !== 'function') {
      setRendered(null)
      return
    }
    const exit = surface.animate(...growKeyframes('out'))
    exit.onfinish = () => setRendered(null)
    return () => exit.cancel()
  }, [popoverEntry])

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const observer = new ResizeObserver(place)
    observer.observe(body)
    return () => observer.disconnect()
    // Keyed on the id, not the entry: a poll hands back a fresh object for the same subject, and the
    // body element it observes isn't remounted for that.
  }, [place, renderedId])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    let frame = 0
    const run = () => {
      frame = 0
      place()
    }
    const onMove = () => {
      if (!frame) frame = requestAnimationFrame(run)
    }
    map.on('move', onMove)
    return () => {
      map.off('move', onMove)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [mapRef, place])

  // ── Hover intent ───────────────────────────────────────────────────────────

  const hoverTimer = useRef(0)
  const setHover = useCallback((id: string | null) => {
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setHoveredId(id), id ? HOVER_IN_MS : HOVER_OUT_MS)
  }, [])
  const holdHover = useCallback(() => window.clearTimeout(hoverTimer.current), [])

  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])

  // A marker removed under the pointer never fires mouseleave, which would otherwise wedge the
  // popover shut: a hover id that matches nothing blocks both the active entry and the pinned ghost.
  useEffect(() => {
    setHoveredId(prev => (prev && !entries.some(e => entryId(e) === prev) ? null : prev))
  }, [entries])

  // Esc clears the pin, matching the panel's Reset.
  useEffect(() => {
    if (!selectedDistinctId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // A focused field or an open dropdown owns Escape first.
      const el = e.target as HTMLElement | null
      if (el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName ?? '')) return
      onSelectRef.current?.(selectedDistinctId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedDistinctId])

  // ── Markers ────────────────────────────────────────────────────────────────

  // Clicking a count badge flies to that city and zooms past DECLUSTER_ZOOM so the cluster breaks into
  // individual faces. Held in a ref, since a face keeps the handlers it was first drawn with.
  const zoomToClusterRef = useRef((lng: number, lat: number) => {
    const map = mapRef.current
    if (!map) return
    map.flyTo({
      center: [lng, lat],
      zoom: Math.max(map.getZoom() + 2, DECLUSTER_ZOOM + 1),
      padding: paddingRef.current,
      duration: 700,
      essential: true,
    })
  })

  const selectFromMarkerRef = useRef((distinctId: string) => {
    suppressFlyRef.current = true
    onSelectRef.current?.(distinctId)
  })

  // Clusters aren't one visitor, so they report as nothing rather than as somebody.
  const onHoverRef = useRef(onHoverVisitor)
  onHoverRef.current = onHoverVisitor
  useEffect(() => {
    onHoverRef.current?.(hoveredId?.startsWith('cluster:') ? null : hoveredId)
  }, [hoveredId])

  // Theme swap: restyle the basemap; the faces over it stay.
  const styledRef = useRef(mapTheme)
  useEffect(() => {
    const map = mapRef.current
    if (!map || styledRef.current === mapTheme) return
    styledRef.current = mapTheme
    map.setStyle(buildBasemapStyle(mapTheme))
  }, [mapTheme, mapRef])

  // Keep basemap/tile load failures (e.g. a missing or invalid /basemap.pmtiles) non-fatal:
  // the visitor markers still render over a blank background instead of crashing the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const onError = (e: ErrorEvent) => console.warn('[live-map] basemap error:', e.error?.message ?? e.error)
    map.on('error', onError)
    return () => {
      map.off('error', onError)
    }
  }, [mapRef])

  // Initial world fit (only when not focused on a visitor); refit on container resize.
  useEffect(() => {
    const map = mapRef.current
    const el = containerRef.current
    if (!map || !el) return

    const fit = () => {
      map.resize()
      place()
      if (selectedRef.current) return
      map.fitBounds(INITIAL_VIEW_BOUNDS, { padding: paddingRef.current, animate: false })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mapRef, containerRef, place])

  // Fly to the selected visitor.
  useEffect(() => {
    selectedRef.current = selectedDistinctId
    const suppressed = suppressFlyRef.current
    suppressFlyRef.current = false
    const map = mapRef.current
    if (!map) return

    if (!selectedDistinctId) {
      flownToRef.current = null
      return
    }

    // Fly once per selection. This effect also re-runs on every poll (visitorIndex is rebuilt each
    // time), and re-centring the viewport on the pinned visitor every 10s isn't following them;
    // it's fighting whoever is trying to look somewhere else.
    if (flownToRef.current === selectedDistinctId) return
    const target = visitorIndex.get(selectedDistinctId)
    if (!target) return
    flownToRef.current = selectedDistinctId
    if (suppressed) return

    map.flyTo({
      center: [target.lng, target.lat],
      // Past the declustering zoom so the selected face is revealed, never inside a count badge.
      zoom: Math.max(map.getZoom(), DECLUSTER_ZOOM + 0.5),
      padding: paddingRef.current,
      duration: 700,
      essential: true,
    })
  }, [selectedDistinctId, mapRef, visitorIndex])

  // Declustering stays responsive at the threshold; the state guard makes it a no-op otherwise.
  // Hysteresis (decluster at ≥6, recluster only below 5.5) stops zoom jitter right at the
  // boundary from repeatedly tearing down and rebuilding every marker.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const onZoom = () =>
      setDeclustered(prev => {
        const zoom = map.getZoom()
        return prev ? zoom >= DECLUSTER_ZOOM - 0.5 : zoom >= DECLUSTER_ZOOM
      })
    onZoom()
    map.on('zoom', onZoom)
    return () => {
      map.off('zoom', onZoom)
    }
  }, [mapRef])

  // The popover too: with no map to project its subject, place() never moves it off the top-left
  // corner, and a visitor picked from the panel would open one there. Not centred: the page's visitor
  // panel grows up from the bottom-left to a cap of 100dvh - 9rem, which covered a centred note and
  // only ever leaves a band of about 80px under the header. Compact is what fits in it.
  if (unavailable) {
    return (
      <div className="absolute inset-0 z-0 h-full w-full">
        <MapUnavailable compact className="justify-start pt-6" />
      </div>
    )
  }

  return (
    <div className="absolute inset-0 z-0 h-full w-full">
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />
      {map && (
        <MapMarkers
          map={map}
          entries={entries}
          selectedId={selectedDistinctId}
          highlightedId={highlightedDistinctId}
          onSelect={selectFromMarkerRef.current}
          onZoomTo={zoomToClusterRef.current}
          onHover={setHover}
        />
      )}
      {rendered && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            ref={popoverRef}
            data-live-popover
            onMouseEnter={holdHover}
            onMouseLeave={() => setHover(null)}
            className="pointer-events-auto absolute top-0 left-0"
          >
            {/* Separate elements: a WAAPI transform outranks inline style, so one element can't both
                track the marker and scale. */}
            <div ref={surfaceRef} className="relative">
              <span
                ref={arrowRef}
                className="absolute size-2.5 rotate-45 rounded-[2px] bg-popover ring-1 ring-border/40"
              />
              <div ref={bodyRef} className={POPOVER_SURFACE}>
                {rendered.type === 'cluster' ? (
                  <ClusterPopover cluster={rendered} />
                ) : (
                  <VisitorPopover
                    marker={rendered}
                    journey={journey}
                    profileHref={profileHref}
                    sessionHref={sessionHref}
                    left={!visitorIndex.has(rendered.distinctId)}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default LiveVisitorMap
