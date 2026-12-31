import { afterEach, describe, expect, it, vi } from 'vitest'

describe('where a site loads Pug from and sends its events', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  for (const [name, base, events, domain] of [
    ['is another domain than that of the API on hosted Pug', 'https://api.pug.sh/', 'https://api.pugs.dev', 'pugs.dev'],
    ['is the server itself otherwise', 'https://pug.example.com/', 'https://pug.example.com', 'pug.example.com'],
    ['is the server in a local setup too', 'http://localhost:3000', 'http://localhost:3000', 'localhost:3000'],
    // The settings page loads this file, so an address that it can't read would cost the whole page.
    ['can be a path of the dashboard', '/api', '/api', '/api'],
  ] as const) {
    it(name, async () => {
      vi.stubEnv('VITE_API_BASE_URL', base)
      vi.resetModules()
      const { EVENTS_URL, USUAL_DOMAIN } = await import('./server-url')

      expect([EVENTS_URL, USUAL_DOMAIN]).toEqual([events, domain])
    })
  }
})
