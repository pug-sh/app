import { afterEach, describe, expect, it, vi } from 'vitest'

const { host, origin } = window.location

const addressesWith = async (base: string) => {
  vi.stubEnv('VITE_API_BASE_URL', base)
  vi.resetModules()
  const { SERVER_URL, EVENTS_URL, USUAL_DOMAIN } = await import('./server-url')
  return [SERVER_URL, EVENTS_URL, USUAL_DOMAIN]
}

describe('what other sites and programs are told to connect to', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('is another domain for a site than for a program on hosted Pug', async () => {
    const addresses = await addressesWith('https://api.pug.sh/')
    expect(addresses).toEqual(['https://api.pug.sh', 'https://api.pugs.dev', 'pugs.dev'])
  })

  it.each([
    ['https://pug.example.com/', 'https://pug.example.com', 'pug.example.com'],
    ['http://localhost:3001', 'http://localhost:3001', 'localhost:3001'],
    // Somewhere else, the path alone would be one of that site's own.
    ['/api', `${origin}/api`, `${host}/api`],
  ])('is the server itself otherwise, in full: %s', async (base, address, domain) => {
    expect(await addressesWith(base)).toEqual([address, address, domain])
  })
})
