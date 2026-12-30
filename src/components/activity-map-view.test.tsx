import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ActivityMapView } from '@/components/activity-map-view'
import { CRASHED, CrashBoundary, withoutWebGL2 } from '@/test/no-webgl'

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock('@/analytics/sentry', () => ({ reportError }))

// The shapes are fetched from the map-assets origin, and nothing here gets far enough to draw them.
vi.mock('@/lib/world-countries', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/world-countries')>()),
  loadWorldCountries: () => new Promise(() => {}),
}))

// The bug: MapLibre's constructor throws GPUInitializationError when the browser has no WebGL2, and
// it threw from an effect, so the route's error boundary took the whole Overview down with the one
// tile that couldn't draw.
it('swaps the map for a note when the browser has no WebGL2, instead of crashing the page', async () => {
  withoutWebGL2()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  // The map is lazy, and transforming MapLibre outlasts findByText's timeout.
  await import('@/components/activity-heatmap-map')
  render(
    <Provider store={createStore()}>
      <CrashBoundary>
        <ActivityMapView countries={[{ iso: 'IN', count: 3 }]} loading={false} error={null} retry={() => {}} />
      </CrashBoundary>
    </Provider>,
  )

  await screen.findByText('Map unavailable in this browser')
  expect(screen.queryByText(CRASHED)).toBeNull()
})

// The same cost for another reason: the map's code is a download of its own, and it failing took the page down too.
it("offers a refresh in the map's place when its code fails to load, instead of crashing the page", async () => {
  vi.resetModules()
  vi.doMock('@/components/activity-heatmap-map', () => {
    throw new Error('offline')
  })
  onTestFinished(() => {
    vi.doUnmock('@/components/activity-heatmap-map')
  })
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
  const { ActivityMapView: FreshMapView } = await import('@/components/activity-map-view')
  render(
    <CrashBoundary>
      <FreshMapView countries={[{ iso: 'IN', count: 3 }]} loading={false} error={null} retry={() => {}} />
    </CrashBoundary>,
  )

  await screen.findByText("Couldn't load the map")
  expect(screen.queryByText(CRASHED)).toBeNull()
  expect(logged).toHaveBeenCalledOnce()
  expect(reportError).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('button', { name: 'Refresh page' }))
  expect(reload).toHaveBeenCalledOnce()
})

it('offers Retry on a failure only where something can run again', () => {
  const failed = (retry?: () => void) => (
    <ActivityMapView countries={[]} loading={false} error="It didn't load" retry={retry} />
  )
  const { rerender } = render(failed())
  expect(screen.getByText("It didn't load")).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()

  const retry = vi.fn()
  rerender(failed(retry))
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(retry).toHaveBeenCalledOnce()
})
