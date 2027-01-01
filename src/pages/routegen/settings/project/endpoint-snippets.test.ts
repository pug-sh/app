import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { attributesOf, runLoader } from '@/test/script-snippets'
import { PUG_CDN_URL, PUG_CDN_VERSION } from '../../overview/setup-platforms'

vi.mock('../server-url', () => ({ EVENTS_URL: 'https://api.pugs.dev' }))
const { loaderCode, oneTagCode } = await import('./endpoint-snippets')

const THROUGH_PROXY = `https://www.example.com/data/${PUG_CDN_VERSION}/main.js`
const snippet = ['proj1', 'pub_1', 'www.example.com/data'] as const

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => void vi.restoreAllMocks())

it('loads the script through the proxy', () => {
  const { loaded, page } = runLoader(loaderCode(...snippet))
  expect(loaded).toEqual([expect.objectContaining({ async: true, src: THROUGH_PROXY })])

  // The bundle says so once it is in place.
  if (page.pug) page.pug.__loaded = '0.1.16'
  loaded[0].onload()
  expect(loaded).toHaveLength(1)
  expect(console.warn).not.toHaveBeenCalled()
})

it.each([
  ['the proxy gives no answer', 'onerror'],
  ['the site sends a page of its own for a route that is gone', 'onload'],
] as const)('loads it from the CDN when %s', (_, event) => {
  const { loaded } = runLoader(loaderCode(...snippet))
  loaded[0][event]()
  expect(loaded).toHaveLength(2)
  expect(loaded[1]).toMatchObject({ async: true, src: PUG_CDN_URL })
  expect(console.warn).not.toHaveBeenCalled()

  loaded[1].onerror()
  expect(loaded).toHaveLength(2)
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(`[Pug SDK] Failed to load ${PUG_CDN_URL}`)
})

it('sends events through it as well', () => {
  const { queued } = runLoader(loaderCode(...snippet))
  const options = {
    apiKey: 'pub_1',
    endpoint: 'https://www.example.com/data',
    fallbackEndpoint: 'https://api.pugs.dev',
  }
  expect(queued).toEqual([['init', ['proj1', options]]])
})

it('says the same in a single tag, for a page that forbids code in it', () => {
  expect(attributesOf(oneTagCode(...snippet))).toEqual({
    async: '',
    src: THROUGH_PROXY,
    'data-project-id': 'proj1',
    'data-api-key': 'pub_1',
    'data-endpoint': 'https://www.example.com/data',
    'data-fallback-endpoint': 'https://api.pugs.dev',
  })
})

it('asks for the script of a name without the cookies of the domain, from both places', () => {
  const name = ['proj1', 'pub_1', 'data.example.com', true] as const
  const { loaded } = runLoader(loaderCode(...name))
  expect(loaded[0]).toMatchObject({
    src: `https://data.example.com/${PUG_CDN_VERSION}/main.js`,
    crossOrigin: 'anonymous',
  })
  loaded[0].onerror()
  expect(loaded[1]).toMatchObject({ src: PUG_CDN_URL, crossOrigin: 'anonymous' })
  expect(attributesOf(oneTagCode(...name))).toMatchObject({ crossorigin: 'anonymous' })
})

it('leaves that out for a proxy, which is on the site itself', () => {
  expect(loaderCode(...snippet)).not.toContain('crossOrigin')
})
