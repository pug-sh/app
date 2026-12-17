import { describe, expect, it } from 'vitest'
import { TILE_ICON_EMOJIS, twemojiFlagSrc, twemojiSrc, twemojiStem } from './twemoji'

// Emoji are built from code points, so this file stays ASCII.
const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)

describe('twemojiStem', () => {
  // Twemoji drops U+FE0F from a file name unless the emoji holds a zero-width joiner (U+200D).
  it.each([
    ['a rocket', e(0x1f680), '1f680'],
    ['a red heart', e(0x2764, 0xfe0f), '2764'],
    ['a red heart without U+FE0F', e(0x2764), '2764'],
    ['keycap #', e(0x23, 0xfe0f, 0x20e3), '23-20e3'],
    ['the copyright sign', e(0xa9, 0xfe0f), 'a9'],
    ['eye in speech bubble', e(0x1f441, 0xfe0f, 0x200d, 0x1f5e8, 0xfe0f), '1f441-fe0f-200d-1f5e8-fe0f'],
    [
      'a kiss with two skin tones',
      e(0x1f9d1, 0x1f3ff, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f9d1, 0x1f3fe),
      '1f9d1-1f3ff-200d-2764-fe0f-200d-1f48b-200d-1f9d1-1f3fe',
    ],
  ])('names %s', (_name, emoji, stem) => {
    expect(twemojiStem(emoji)).toBe(stem)
  })
})

describe('twemojiSrc', () => {
  it('puts country flags, and only them, under flags/', () => {
    expect(twemojiSrc(e(0x1f1ee, 0x1f1f3))).toBe('/twemoji/flags/1f1ee-1f1f3.svg')
    expect(twemojiSrc(e(0x1f3f4, 0x200d, 0x2620, 0xfe0f))).toBe('/twemoji/1f3f4-200d-2620-fe0f.svg')
    expect(twemojiSrc(e(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f))).toBe(
      '/twemoji/1f3f4-e0067-e0062-e0065-e006e-e0067-e007f.svg',
    )
    expect(twemojiFlagSrc('in')).toBe('/twemoji/flags/1f1ee-1f1f3.svg')
  })

  it('keeps every tile icon at the file it had', () => {
    expect(TILE_ICON_EMOJIS.map(twemojiSrc)).toEqual(
      ['1f4c8', '1f4ca', '1f4c9', '1f195', '1f3af', '26a1', '1f680', '2728', '1f525', '1f4a1'].map(
        stem => `/twemoji/${stem}.svg`,
      ),
    )
  })
})
