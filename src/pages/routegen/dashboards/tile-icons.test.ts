import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { expect, it } from 'vitest'
import { TileHeaderSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { resolvePugEmojiData } from '@/components/emoji-picker/emoji-data'
import { twemojiStem } from '@/lib/twemoji'
import { TWEMOJI_STEMS } from '@/lib/twemoji-manifest'
import { tileIcon } from './tile-icons'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const validator = createValidator()
const fits = (icon: string) => validator.validate(TileHeaderSchema, create(TileHeaderSchema, { icon })).kind === 'valid'

it('keeps an emoji the field holds as it is', () => {
  const thumbsUp = e(0x1f44d, 0x1f3fd)
  expect(tileIcon(thumbsUp)).toBe(thumbsUp)
})

it('takes the tones off a kiss, which with them is longer than the field', () => {
  const kiss = e(0x1f469, 0x1f3fb, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f468, 0x1f3fb)
  expect(fits(kiss)).toBe(false)
  expect(fits(tileIcon(kiss))).toBe(true)
  expect(tileIcon(kiss)).toBe(e(0x1f469, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f468))
})

it('stores every emoji the picker offers, in every tone, as one Twemoji draws', async () => {
  const { emojis } = await resolvePugEmojiData('en', {})
  const offered = emojis.flatMap(({ emoji, skins }) => [emoji, ...Object.values(skins ?? {})])
  const refused = offered.map(tileIcon).filter(icon => [...icon].length > 8 || !TWEMOJI_STEMS.has(twemojiStem(icon)))
  expect(refused).toEqual([])
})
