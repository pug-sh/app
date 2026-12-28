import { act, render } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import ActivityHeatmapMap from './activity-heatmap-map'

// A map that only remembers who listens to it. What it draws needs WebGL.
const { map, heard } = vi.hoisted(() => {
  const heard = new Map<string, (e: object) => void>()
  const canvas = { style: { cursor: '' } }
  return {
    heard,
    map: {
      on: (type: string, _layer: string, listener: (e: object) => void) => heard.set(type, listener),
      off: () => {},
      addSource: () => {},
      addLayer: () => {},
      getSource: () => undefined,
      getLayer: () => undefined,
      getCanvas: () => canvas,
      resize: () => {},
      fitBounds: () => {},
    },
  }
})
vi.mock('@/hooks/use-maplibre-map', () => ({
  useMaplibreMap: () => ({
    containerRef: { current: null },
    mapRef: { current: map },
    ready: true,
    unavailable: false,
  }),
  useMapTheme: () => ({ vars: {} }),
}))
vi.mock('@/lib/world-countries', () => ({
  ALPHA2_TO_M49: {},
  loadWorldCountries: async () => ({ type: 'FeatureCollection', features: [] }),
}))
vi.mock('@/lib/canvas-snapshot', () => ({ registerCanvasSnapshot: () => () => {} }))

beforeEach(() => heard.clear())

it('tells which country with data was clicked, and where in the window', async () => {
  const onCountrySelect = vi.fn()
  await act(async () => {
    render(<ActivityHeatmapMap countries={[{ iso: 'IN', count: 3 }]} onCountrySelect={onCountrySelect} />)
  })
  const click = (alpha2?: string) =>
    heard.get('click')?.({
      features: alpha2 ? [{ properties: { alpha2 } }] : [],
      point: { x: 1, y: 2 },
      originalEvent: new MouseEvent('click', { clientX: 301, clientY: 402 }),
    })
  click('IN')
  click('US')
  click()
  expect(onCountrySelect.mock.calls).toEqual([['IN', { x: 301, y: 402 }]])
})
