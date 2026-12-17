import { describe, expect, it } from 'vitest'
import { twemojiInText } from './twemoji-text'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const ROCKET = e(0x1f680)

describe('twemojiInText', () => {
  it('splits an emoji from the text around it', () => {
    expect(twemojiInText(`Shipped ${ROCKET}!`)).toEqual(['Shipped ', { emoji: ROCKET }, '!'])
    expect(twemojiInText(ROCKET + ROCKET)).toEqual([{ emoji: ROCKET }, { emoji: ROCKET }])
    expect(twemojiInText('')).toEqual([])
  })

  it.each([
    ['a copyright sign sent as an emoji', e(0xa9, 0xfe0f)],
    ['a keycap', e(0x31, 0xfe0f, 0x20e3)],
    ['a country flag', e(0x1f1ee, 0x1f1f3)],
    ['a family', e(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)],
    ['a skin tone', e(0x1f44d, 0x1f3fd)],
  ])('takes %s whole', (_name, emoji) => {
    expect(twemojiInText(`a${emoji}b`)).toEqual(['a', { emoji }, 'b'])
  })

  it.each([
    ['a plain copyright sign', `${e(0xa9)} 2026`],
    ['digits, which keycaps start with', '1 in 10, #1'],
    ['a watch sent as text', e(0x231a, 0xfe0e)],
    ["a dog joined to a rocket, which Twemoji doesn't draw", e(0x1f436, 0x200d, 0x1f680)],
  ])('leaves %s as text', (_name, text) => {
    expect(twemojiInText(text)).toEqual([text])
  })
})
