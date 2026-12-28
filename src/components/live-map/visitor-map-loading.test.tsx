import { create } from '@bufbuild/protobuf'
import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { MapOptions } from 'maplibre-gl'
import { beforeEach, expect, it, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import LiveVisitorMap from '@/components/live-map/visitor-map'
import { themeContrastAtom } from '@/data/theme.atoms'

const { setStyle } = vi.hoisted(() => ({ setStyle: vi.fn() }))

// A map whose tiles never arrive, so it never says it has loaded.
vi.mock('maplibre-gl', async importOriginal => {
  const original = await importOriginal<typeof import('maplibre-gl')>()
  class StuckMap {
    container: HTMLElement
    canvas = document.createElement('div')
    setStyle = setStyle
    constructor({ container }: MapOptions) {
      this.container = container as HTMLElement
      this.container.append(this.canvas)
    }
    getContainer = () => this.container
    getCanvasContainer = () => this.canvas
    getZoom = () => 2
    getBearing = () => 0
    getPitch = () => 0
    project = () => new original.Point(0, 0)
    on() {}
    off() {}
    resize() {}
    fitBounds() {}
    remove() {}
  }
  return { ...original, Map: StuckMap }
})

const VISITORS = [create(ActivityEventSchema, { distinctId: 'v1', autoProperties: { $country: 'IN' } })]

const mount = () => {
  const store = createStore()
  render(
    <Provider store={store}>
      <LiveVisitorMap visitors={VISITORS} />
    </Provider>,
  )
  return store
}

beforeEach(() => {
  setStyle.mockReset()
})

it('puts visitors on the map before its tiles arrive', () => {
  mount()
  expect(screen.getByRole('button', { name: /^Visitor from/ })).toBeTruthy()
})

it('draws the map again for a new theme, and not as it opens', () => {
  const store = mount()
  expect(setStyle).not.toHaveBeenCalled()
  act(() => store.set(themeContrastAtom, 'high'))
  expect(setStyle).toHaveBeenCalledTimes(1)
})
