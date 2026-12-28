import { afterEach, describe, expect, it, vi } from 'vitest'
import { twemojiStem } from '@/lib/twemoji'
import { TWEMOJI_STEMS } from '@/lib/twemoji-manifest'
import { resolvePugEmojiData, searchEmoji } from './emoji-data'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const ROCKET = e(0x1f680)
const THUMBS_UP = '1f44d'

describe('resolvePugEmojiData', () => {
  afterEach(() => {
    vi.doUnmock('@/lib/twemoji-manifest')
    vi.doUnmock('emojibase-data/en/messages.json')
    vi.resetModules()
  })

  // All that Unicode 17 has, and a later one only adds. Fewer means a spelling the manifest's names don't match.
  it('offers every emoji Twemoji draws, with their skins', async () => {
    const { emojis } = await resolvePugEmojiData('en', {})

    expect(emojis.length).toBeGreaterThanOrEqual(1914)
    expect(emojis.filter(({ skins }) => skins).length).toBeGreaterThanOrEqual(330)
    const stems = emojis.flatMap(({ emoji, skins }) => [emoji, ...Object.values(skins ?? {})]).map(twemojiStem)
    expect(stems.filter(stem => !TWEMOJI_STEMS.has(stem))).toEqual([])
  })

  // Twemoji draws the bare skin tones, hair styles and flag letters too, which Emojibase files apart from the rest.
  it('offers no part of an emoji', async () => {
    const { emojis, categories } = await resolvePugEmojiData('en', {})

    expect(emojis.filter(({ category }) => !categories.some(({ index }) => index === category))).toEqual([])
    const offered = emojis.map(({ emoji }) => emoji)
    expect([e(0x1f3fb), e(0x1f9b0), e(0x1f1e6)].filter(part => offered.includes(part))).toEqual([])
  })

  // As when Emojibase moves to a new Unicode release before Twemoji does.
  it('leaves out what Twemoji has no file for', async () => {
    const all = (await resolvePugEmojiData('en', {})).emojis
    const missing = [ROCKET, e(0x1f44d, 0x1f3fd)].map(twemojiStem)
    vi.resetModules()
    vi.doMock('@/lib/twemoji-manifest', () => ({
      TWEMOJI_STEMS: new Set([...TWEMOJI_STEMS].filter(stem => !missing.includes(stem))),
    }))
    const { emojis } = await (await import('./emoji-data')).resolvePugEmojiData('en', {})

    expect(emojis).toHaveLength(all.length - 1)
    expect(emojis.some(({ emoji }) => emoji === ROCKET)).toBe(false)
    // A skin tone is one setting for the whole grid, so an emoji has all five or none.
    expect(emojis.find(({ emoji }) => twemojiStem(emoji) === THUMBS_UP)?.skins).toBeUndefined()
  })

  it('spells each skin tone', async () => {
    const { emojis, skinTones } = await resolvePugEmojiData('en', {})

    expect(emojis.find(({ emoji }) => twemojiStem(emoji) === THUMBS_UP)?.skins).toEqual({
      light: e(0x1f44d, 0x1f3fb),
      'medium-light': e(0x1f44d, 0x1f3fc),
      medium: e(0x1f44d, 0x1f3fd),
      'medium-dark': e(0x1f44d, 0x1f3fe),
      dark: e(0x1f44d, 0x1f3ff),
    })
    expect(skinTones['medium-dark']).toBe('Medium-dark skin tone')
  })

  it('names the categories, in order', async () => {
    const { categories } = await resolvePugEmojiData('en', {})

    expect(categories.map(({ label }) => label)).toEqual([
      'Smileys & emotion',
      'People & body',
      'Animals & nature',
      'Food & drink',
      'Travel & places',
      'Activities',
      'Objects',
      'Symbols',
      'Flags',
    ])
  })

  // Frimousse's own data leaves them out on Windows, which has no glyphs for them.
  it('keeps country flags', async () => {
    const { emojis } = await resolvePugEmojiData('en', {})

    expect(emojis.find(({ emoji }) => emoji === e(0x1f1ee, 0x1f1f3))).toMatchObject({
      label: 'Flag: India',
      category: 9,
    })
  })

  it('finds an emoji by its shortcodes, with and without colons', async () => {
    const { emojis } = await resolvePugEmojiData('en', {})
    const tagsOf = (stem: string) => emojis.find(({ emoji }) => twemojiStem(emoji) === stem)?.tags

    expect(tagsOf('1f680')).toEqual(expect.arrayContaining(['launch', 'rocket', ':rocket:']))
    expect(tagsOf(THUMBS_UP)).toEqual(expect.arrayContaining([':+1:', ':thumbsup:']))
  })

  it('tries again after a load that failed', async () => {
    let gone = true
    vi.resetModules()
    vi.doMock('emojibase-data/en/messages.json', importOriginal => {
      if (gone) throw new TypeError('Failed to fetch dynamically imported module')
      return importOriginal()
    })
    const { resolvePugEmojiData } = await import('./emoji-data')
    await expect(resolvePugEmojiData('en', {})).rejects.toThrow()

    gone = false
    expect((await resolvePugEmojiData('en', {})).emojis.some(({ emoji }) => emoji === ROCKET)).toBe(true)
  })

  it('names them in the language of the app, and still knows GitHub’s shortcodes', async () => {
    vi.resetModules()
    localStorage.setItem('pug:language', '"ru"')
    await (await import('@/lib/languages')).loadLanguage()
    const { resolvePugEmojiData, searchEmoji } = await import('./emoji-data')
    const { emojis, categories } = await resolvePugEmojiData('en', {})
    localStorage.clear()

    expect(categories.filter(({ label }) => !/[а-я]/i.test(label))).toEqual([])
    expect(['ракета', 'rocket', ':rocket:'].map(typed => searchEmoji(emojis, typed)[0].emoji)).toEqual(
      Array(3).fill(ROCKET),
    )
  })

  it('never fetches', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch')

    await resolvePugEmojiData('en', {})

    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('searchEmoji', () => {
  const find = async (query: string) =>
    searchEmoji((await resolvePugEmojiData('en', {})).emojis, query).map(({ label }) => label)

  it.each([
    // An astronaut has it as a keyword.
    ['rocket', 'Rocket'],
    // A heart on fire, a firefighter and a fire engine come earlier in Unicode's order.
    ['fire', 'Fire'],
    // A shortcode alone: its name is Automobile.
    ['car', 'Automobile'],
    [':tada:', 'Party popper'],
    ['+1', 'Thumbs up'],
    ['us', 'Flag: United States'],
    // There is a chart increasing with yen too.
    ['  Chart Inc', 'Chart increasing'],
    // A whole word, before a rainbow.
    ['rain', 'Cloud with rain'],
    // The first word, before a bus stop.
    ['stop', 'Stop sign'],
    // The start of a word, before a parrot.
    ['arro', 'Up arrow'],
    [':stop_sign:', 'Stop sign'],
    // As typed on a keyboard without the umlaut.
    ['turkiye', 'Flag: T\u00fcrkiye'],
  ])('puts the best match for "%s" first', async (query, label) => {
    expect((await find(query))[0]).toBe(label)
  })

  it('finds by keyword, after what is named so', async () => {
    const found = await find('rocket')

    expect(found).toContain('Astronaut')
    expect(found.indexOf('Astronaut')).toBeGreaterThan(found.indexOf('Rocket'))
  })

  it('finds a flag by its country code', async () => {
    expect(await find('vn')).toContain('Flag: Vietnam')
  })

  it('finds nothing for what no emoji is called', async () => {
    expect(await find('qqq')).toEqual([])
  })
})
