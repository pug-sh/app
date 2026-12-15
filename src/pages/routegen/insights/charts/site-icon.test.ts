import { createStore } from 'jotai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { siteIconAtom } from './site-icon'

const answer = (type: string, status = 200) => new Response(new Blob(['icon'], { type }), { status })

const serve = (fetcher: () => Promise<Response>) => {
  const spy = vi.fn(fetcher)
  vi.stubGlobal('fetch', spy)
  return spy
}

// The icon once the service has answered. Null before that too, hence the wait.
const iconOf = async (domain: string) => {
  const store = createStore()
  const stop = store.sub(siteIconAtom(domain), () => {})
  await new Promise(resolve => setTimeout(resolve, 30))
  const icon = store.get(siteIconAtom(domain))
  stop()
  return icon
}

describe('siteIconAtom', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  // An exported chart can't load an image by address.
  it('gives the icon as a data URL', async () => {
    const fetcher = serve(async () => answer('image/png'))
    expect(await iconOf('x.com')).toBe(`data:image/png;base64,${btoa('icon')}`)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://favicons.pug.sh/x.com')
  })

  it.each([
    ['has no icon for the site', async () => answer('image/svg+xml')],
    ['fails', async () => answer('image/png', 500)],
    ['is out of reach', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('gives none when the service %s', async (_name, fetcher) => {
    const spy = serve(fetcher)
    expect(await iconOf('x.com')).toBeNull()
    expect(spy).toHaveBeenCalledOnce()
  })

  it('asks for nothing in an air-gapped build', async () => {
    vi.stubEnv('VITE_AIR_GAP', 'true')
    const fetcher = serve(async () => answer('image/png'))
    expect(await iconOf('x.com')).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
