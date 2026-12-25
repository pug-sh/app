import { afterEach, expect, it, vi } from 'vitest'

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
