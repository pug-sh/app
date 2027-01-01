import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { attributesOf, runLoader } from '@/test/script-snippets'
import { PLATFORM_ORDER, PLATFORMS } from './setup-platforms'

const [loader, oneTag] = PLATFORMS.script.sections.map(section => section.code('proj1', 'pub_1'))
const FROM_CDN = expect.stringMatching(/^https:\/\/cdn\.pugs\.dev\/v\d+\.\d+\.\d+\/pug\.min\.js$/)

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => void vi.restoreAllMocks())

it('loads the SDK from the CDN and starts it', () => {
  const { loaded, queued } = runLoader(loader)
  expect(loaded).toEqual([expect.objectContaining({ async: true, src: FROM_CDN })])
  expect(queued).toEqual([['init', ['proj1', { apiKey: 'pub_1' }]]])

  loaded[0].onerror()
  expect(loaded).toHaveLength(1)
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(`[Pug SDK] Failed to load ${loaded[0].src}`)
})

it('leaves a page alone that has something else called pug', () => {
  const { loaded } = runLoader(loader, { pug: { init: () => {} } })
  expect(loaded).toEqual([])
  expect(console.warn).toHaveBeenCalledOnce()
})

it('says the same in a single tag, for a page that forbids code in it', () => {
  expect(attributesOf(oneTag)).toEqual({
    async: '',
    src: FROM_CDN,
    'data-project-id': 'proj1',
    'data-api-key': 'pub_1',
  })
})

// Whoever pastes a snippet sends what is in it. An app sends its first event by itself, and a server only what it is told.
it.each(PLATFORM_ORDER)('keeps the sample user out of the steps on %s', id => {
  const code = PLATFORMS[id].sections.map(section => section.code('proj1', 'pub_1')).join('\n')
  expect(code).not.toContain('ada@example.com')
  expect(code.includes('user_123')).toBe(!!PLATFORMS[id].needsPrivateKey)
})

it('asks for consent before it says who somebody is, which the script tag ignores without it', () => {
  const later = PLATFORMS.script.later.code('proj1', 'pub_1')
  const { queued } = runLoader(loader.replace('</script>', `${later}</script>`))
  expect(queued).toEqual([
    ['init', ['proj1', { apiKey: 'pub_1' }]],
    ['setTrackingConsent', ['granted']],
    ['identify', ['user_123', { email: 'ada@example.com', plan: 'pro' }]],
    ['track', ['signup', { method: 'google' }]],
  ])
})
