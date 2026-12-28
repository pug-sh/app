import { useAtomValue } from 'jotai'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ClusterView, MarkerView } from '@/components/live-map/marker-views'
import { entryId, entrySignature, type MapEntry } from '@/components/live-map/markers'
import { displayPos, scatterCellDeg } from '@/components/live-map/scatter'
import { themeRevisionAtom } from '@/data/theme.atoms'

const FADE_MS = 280
// Half the largest badge and its halo.
const EDGE = 32

type Handlers = {
  onSelect: (distinctId: string) => void
  onZoomTo: (lng: number, lat: number) => void
  onHover: (id: string | null) => void
}

type FaceProps = Handlers & {
  id: string
  entry: MapEntry
  selected: boolean
  highlighted: boolean
  leaving: boolean
  signature: string
}

// Pinned and pointed-at markers rise above their neighbours, the pointer's target highest, since its
// halo is the thinner of the two and would otherwise be hidden under a face beside it.
const stackFor = (selected: boolean, highlighted: boolean) => {
  if (highlighted) return 25
  return selected ? 20 : undefined
}

const Face = memo(
  function Face({ id, entry, selected, highlighted, leaving, onSelect, onZoomTo, onHover }: FaceProps) {
    return (
      <div
        className={`live-visitor-marker absolute top-0 left-0 will-change-transform transition-opacity duration-[280ms] ease-[ease] starting:opacity-0 ${leaving ? 'pointer-events-none opacity-0' : ''}`}
        style={{ zIndex: stackFor(selected, highlighted) }}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={() => onHover(null)}
      >
        {entry.type === 'cluster' ? (
          <ClusterView cluster={entry} onZoomTo={onZoomTo} />
        ) : (
          <MarkerView marker={entry} selected={selected} highlighted={highlighted} onSelect={onSelect} />
        )}
      </div>
    )
  },
  (prev, next) => prev.signature === next.signature && prev.leaving === next.leaving,
)

type Shown = { id: string; entry: MapEntry; leaving: boolean }

// One already on the map keeps its place in the page, so nothing moves under the pointer.
const reconcile = (shown: Shown[], entries: MapEntry[]) => {
  const next = new Map(entries.map(entry => [entryId(entry), entry]))
  const kept = shown.map(({ id, entry }) => {
    const found = next.get(id)
    next.delete(id)
    return { id, entry: found ?? entry, leaving: !found }
  })
  return [...kept, ...Array.from(next, ([id, entry]) => ({ id, entry, leaving: false }))]
}

type Props = Handlers & {
  map: MapLibreMap
  entries: MapEntry[]
  selectedId: string | null
  highlightedId: string | null
}

// The faces and counts, in one layer over the map. A pan moves the layer, and only a zoom moves each of them.
export const MapMarkers = memo(function MapMarkers({ map, entries, selectedId, highlightedId, ...handlers }: Props) {
  // Rings and halos take their colours from the theme, so it's part of what each face shows.
  const themeRevision = useAtomValue(themeRevisionAtom)
  const [{ of, shown }, setState] = useState(() => ({ of: entries, shown: reconcile([], entries) }))
  if (of !== entries) setState({ of: entries, shown: reconcile(shown, entries) })
  const layerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!shown.some(({ leaving }) => leaving)) return
    const timer = window.setTimeout(
      () => setState(prev => ({ ...prev, shown: prev.shown.filter(({ leaving }) => !leaving) })),
      FADE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [shown])

  // The faces on the page: `shown` can be ahead of it, since React draws them in the background.
  const facesRef = useRef<Shown[]>([])
  // Where the map was when they were last placed, and whether some were left out of view.
  const placedRef = useRef({ x: 0, y: 0, zoom: Number.NaN, bearing: 0, pitch: 0, parked: false })
  const place = useCallback(
    (moving: boolean) => {
      const layer = layerRef.current
      if (!layer) return
      const zoom = map.getZoom()
      const bearing = map.getBearing()
      const pitch = map.getPitch()
      const { x, y } = map.project([0, 0])
      const last = placedRef.current
      const flat = pitch === 0 && last.pitch === 0
      if (moving && flat && !last.parked && zoom === last.zoom && bearing === last.bearing) {
        layer.style.transform = `translate(${x - last.x}px, ${y - last.y}px)`
        return
      }
      const { clientWidth, clientHeight } = map.getContainer()
      layer.style.transform = ''
      const cell = scatterCellDeg(zoom)
      let parked = false
      facesRef.current.forEach(({ entry }, i) => {
        const face = layer.children[i] as HTMLElement
        const point = map.project(displayPos(entry, cell))
        const outside =
          point.x < -EDGE || point.y < -EDGE || point.x > clientWidth + EDGE || point.y > clientHeight + EDGE
        // Moving a face costs the browser a style pass, so while the map moves, those out of view wait in one spot.
        if (moving && outside) {
          parked = true
          face.style.transform = 'translate(-9999px)'
          return
        }
        // Whole pixels only at rest: in motion they stutter.
        const at = moving ? point : point.round()
        face.style.transform = `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`
      })
      placedRef.current = { x, y, zoom, bearing, pitch, parked }
    },
    [map],
  )

  useLayoutEffect(() => {
    facesRef.current = shown
    place(false)
  }, [place, shown])

  useEffect(() => {
    const onMove = () => place(true)
    const onEnd = () => place(false)
    map.on('move', onMove)
    map.on('moveend', onEnd)
    return () => {
      map.off('move', onMove)
      map.off('moveend', onEnd)
    }
  }, [map, place])

  return createPortal(
    <div
      ref={layerRef}
      className="absolute top-0 left-0 will-change-transform"
      onMouseDown={e => e.preventDefault()}
      onDragStart={e => e.preventDefault()}
    >
      {shown.map(({ id, entry, leaving }) => (
        <Face
          key={id}
          id={id}
          entry={entry}
          selected={id === selectedId}
          highlighted={id === highlightedId}
          leaving={leaving}
          signature={entrySignature(entry, selectedId, highlightedId, themeRevision)}
          {...handlers}
        />
      ))}
    </div>,
    map.getCanvasContainer(),
  )
})
