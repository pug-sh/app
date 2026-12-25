import { afterEach, expect, it, vi } from 'vitest'
import { translatePage } from '@/test/page-translator'

const sdk = vi.hoisted(() => ({ init: vi.fn(), track: vi.fn(), identify: vi.fn(), reset: vi.fn() }))
vi.mock('@pug-sh/browser', () => sdk)

// The module reads whether it has a project once, as it loads.
const load = async () => {
  vi.stubEnv('VITE_PUG_PROJECT_ID', 'p1')
  vi.stubEnv('VITE_PUG_PUBLIC_KEY', 'key')
  vi.resetModules()
  return import('./pug')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

it("sends a feature's details beside its name", async () => {
  const { trackFeature } = await load()

  trackFeature({ featureId: 'notes.open', featureName: 'Open note' }, { noteKind: 'person' })

  const sent = { featureId: 'notes.open', featureName: 'Open note', noteKind: 'person' }
  expect(sdk.track).toHaveBeenCalledWith('feature_used', sent, undefined)
})

it('counts a page the browser translates', async () => {
  document.documentElement.lang = 'en'
  const { initAnalytics } = await load()
  initAnalytics()
  expect(sdk.track).not.toHaveBeenCalled()

  document.documentElement.lang = 'es'
  translatePage(document.body)
  await vi.waitFor(() => expect(sdk.track).toHaveBeenCalledWith('page_translated', { language: 'es' }, undefined))
})
