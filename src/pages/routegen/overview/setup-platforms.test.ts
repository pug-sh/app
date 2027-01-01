import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { attributesOf, runLoader } from '@/test/script-snippets'
import { PLATFORMS } from './setup-platforms'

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
