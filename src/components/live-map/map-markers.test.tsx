import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { beforeEach, expect, it, vi } from 'vitest'
import { MapMarkers } from '@/components/live-map/map-markers'
import type { MapEntry } from '@/components/live-map/markers'
import { themeContrastAtom } from '@/data/theme.atoms'

const { drawn } = vi.hoisted(() => ({ drawn: vi.fn() }))
vi.mock('@/components/identity-avatar', () => ({
  default: ({ id }: { id: string }) => {
    drawn(id)
    return <i data-testid={id} />
  },
}))

const visitor = (distinctId: string, lng = 0, kind = 'page_view'): MapEntry => ({
  type: 'visitor',
  distinctId,
  identity: { label: distinctId, isFallback: true },
  iso: 'IN',
  page: '/',
  kind,
  detail: '',
  device: '',
  lat: 0,
  lng,
  offsetLat: 0,
  offsetLng: 0,
})

// A flat map 800 by 600 with the camera's place in view: a degree is `zoom` pixels.
const mapAt = () => {
  const canvas = document.body.appendChild(document.createElement('div'))
  const handlers = new Map<string, () => void>()
  const camera = { x: 100, y: 100, zoom: 2, bearing: 0, pitch: 0 }
  const map = {
    getZoom: () => camera.zoom,
    getBearing: () => camera.bearing,
    getPitch: () => camera.pitch,
    getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
    getCanvasContainer: () => canvas,
    project: ([lng, lat]: [number, number]) => {
      const point = { x: camera.x + lng * camera.zoom, y: camera.y - lat * camera.zoom }
      return { ...point, round: () => ({ x: Math.round(point.x), y: Math.round(point.y) }) }
    },
    on: (type: string, handler: () => void) => handlers.set(type, handler),
    off: (type: string) => handlers.delete(type),
  } as unknown as MapLibreMap
  const move = (to: Partial<typeof camera>) => {
    Object.assign(camera, to)
    handlers.get('move')?.()
  }
  return { map, move, stop: () => handlers.get('moveend')?.() }
}

const face = (id: string) => screen.getByTestId(id).closest('.live-visitor-marker') as HTMLElement
const layer = () => face('a').parentElement as HTMLElement

const draw = (map: MapLibreMap, entries: MapEntry[], highlightedId: string | null = null) => (
  <MapMarkers
    map={map}
    entries={entries}
    selectedId={null}
    highlightedId={highlightedId}
    onSelect={vi.fn()}
    onZoomTo={vi.fn()}
    onHover={vi.fn()}
  />
)

beforeEach(() => {
  drawn.mockReset()
})

it('moves the layer in a pan, and each face in a zoom', () => {
  const { map, move, stop } = mapAt()
  render(draw(map, [visitor('a', 10)]))
  expect(face('a').style.transform).toBe('translate(-50%, -50%) translate(120px, 100px)')

  move({ x: 130.4 })
  expect(layer().style.transform).toBe('translate(30.400000000000006px, 0px)')
  expect(face('a').style.transform).toContain('translate(120px, 100px)')

  move({ zoom: 3 })
  expect(layer().style.transform).toBe('')
  expect(face('a').style.transform).toContain('translate(160.4px, 100px)')

  stop()
  expect(face('a').style.transform).toContain('translate(160px, 100px)')
})

// A shift of the layer says where a face is only while the map is flat, and turned as it was.
it.each([{ bearing: 20 }, { pitch: 30 }])('places each face when the map moves with %o', turned => {
  const { map, move } = mapAt()
  render(draw(map, [visitor('a', 10)]))
  move({ x: 130, ...turned })
  expect(layer().style.transform).toBe('')
  expect(face('a').style.transform).toContain('translate(150px, 100px)')
})

it('places each face when a tilted map is flat again', () => {
  const { map, move } = mapAt()
  render(draw(map, [visitor('a', 10)]))
  move({ pitch: 30 })
  move({ x: 130, pitch: 0 })
  expect(layer().style.transform).toBe('')
  expect(face('a').style.transform).toContain('translate(150px, 100px)')
})

it('brings in a face from outside the view when a pan follows a zoom', () => {
  const { map, move } = mapAt()
  render(draw(map, [visitor('a'), visitor('far', 500)]))
  move({ zoom: 3 })
  expect(face('far').style.transform).toBe('translate(-9999px)')

  move({ x: -900 })
  expect(face('far').style.transform).toContain('translate(600px, 100px)')
  expect(face('a').style.transform).toBe('translate(-9999px)')
})

it('draws a face again only when something it shows has changed', () => {
  const { map } = mapAt()
  const { rerender } = render(draw(map, [visitor('a'), visitor('b')]))
  drawn.mockClear()

  rerender(draw(map, [visitor('a', 5), visitor('b')]))
  expect(drawn).not.toHaveBeenCalled()
  expect(face('a').style.transform).toContain('translate(110px, 100px)')

  rerender(draw(map, [visitor('a', 5), visitor('b')], 'b'))
  expect(drawn.mock.calls).toEqual([['b']])
})

it('draws every face again for a new theme', () => {
  const store = createStore()
  const { map } = mapAt()
  render(<Provider store={store}>{draw(map, [visitor('a'), visitor('b')])}</Provider>)
  drawn.mockClear()
  act(() => store.set(themeContrastAtom, 'high'))
  expect(drawn.mock.calls).toEqual([['a'], ['b']])
})

it('keeps a face that fades out until it has, and brings back the same one', () => {
  vi.useFakeTimers()
  try {
    const { map } = mapAt()
    const { rerender } = render(draw(map, [visitor('a'), visitor('b')]))
    const leaving = face('b')
    rerender(draw(map, [visitor('a')]))
    expect(leaving.className).toContain(' opacity-0')

    rerender(draw(map, [visitor('a'), visitor('b')]))
    expect(face('b')).toBe(leaving)
    expect(leaving.className).not.toContain(' opacity-0')

    rerender(draw(map, [visitor('a')]))
    act(() => vi.advanceTimersByTime(280))
    expect(screen.queryByTestId('b')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

// React draws new faces in the background, so the map can move before they are on the page.
it('moves the faces on the page while more are being drawn', () => {
  const { map, move } = mapAt()
  const { rerender } = render(draw(map, [visitor('a')]))
  drawn.mockImplementation(id => id === 'b' && move({ zoom: 3 }))
  rerender(draw(map, [visitor('a'), visitor('b', 10)]))
  expect(face('b').style.transform).toContain('translate(130px, 100px)')
})
