import { afterEach, describe, expect, it } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { BUILTINS } from '@/theme/builtin'
import { compileVariant } from '@/theme/compile'
import { ACCESS_MODES, type AccessMode, POLARITIES, type Polarity } from '@/theme/tokens'
import { deltaE } from './color/cvd'
import { fromHex } from './color/oklch'
import { pugDataPalette, setSeriesPalette } from './event-colors'
import { categoryColor, categoryLabel, hasDefaultEmoji, NOTE_CATEGORIES, noteEmoji } from './note-categories'
import { twemojiStem } from './twemoji'
import { TWEMOJI_STEMS } from './twemoji-manifest'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)

describe('noteEmoji', () => {
  it('defaults by category and origin', () => {
    expect(noteEmoji({ emoji: '', category: Category.RELEASE, origin: Origin.PERSON })).toBe(e(0x1f680))
    expect(noteEmoji({ emoji: '', category: Category.TRAFFIC, origin: Origin.BURST })).toBe(e(0x1f916))
    expect(noteEmoji({ emoji: '', category: Category.TRAFFIC, origin: Origin.PERSON })).toBe(e(0x1f4c8))
    expect(noteEmoji({ emoji: '', category: Category.UNSPECIFIED, origin: Origin.PERSON })).toBe(e(0x1f4cc))
    expect(noteEmoji({ emoji: e(0x1f389), category: Category.RELEASE, origin: Origin.PERSON })).toBe(e(0x1f389))
  })

  // The server learns of a new Twemoji release, or a new category, before an open tab does. A dog joined to a rocket
  // stands for an emoji newer than this build.
  it("falls back to a default for what this build doesn't know", () => {
    const newer = e(0x1f436, 0x200d, 0x1f680)
    expect(noteEmoji({ emoji: newer, category: Category.RELEASE, origin: Origin.PERSON })).toBe(e(0x1f680))
    expect(noteEmoji({ emoji: '', category: 99 as Category, origin: Origin.PERSON })).toBe(e(0x1f4cc))
  })

  // A burst has its own default; every other note pug writes takes its category's.
  it("gives a gap note whose emoji this build lacks its category's", () => {
    const newer = e(0x1f436, 0x200d, 0x1f680)
    expect(noteEmoji({ emoji: newer, category: Category.DATA, origin: Origin.TRAFFIC_GAP })).toBe(e(0x26a0, 0xfe0f))
  })
})

describe('hasDefaultEmoji', () => {
  it.each([
    ['none of its own', '', Category.RELEASE, true],
    ['the default, picked', e(0x1f680), Category.RELEASE, true],
    ['the default in its other spelling', e(0x26a0), Category.DATA, true],
    ["another of the category's", e(0x1f389), Category.RELEASE, false],
    ["another category's default", e(0x1f525), Category.RELEASE, false],
    ['the default of a note without a category', e(0x1f4cc), Category.UNSPECIFIED, true],
  ])('with %s', (_name, emoji, category, isDefault) => expect(hasDefaultEmoji({ emoji, category })).toBe(isDefault))
})

describe('NOTE_CATEGORIES', () => {
  it('names the categories', () => {
    expect(NOTE_CATEGORIES.map(c => categoryLabel(c.category))).toEqual([
      'Release',
      'Campaign',
      'Incident',
      'Experiment',
      'Traffic',
      'Data',
      'Audience',
      'Other',
    ])
  })

  it('has every category but the unspecified one, once', () => {
    const all = Object.values(Category).filter(value => typeof value === 'number')
    expect(NOTE_CATEGORIES.map(c => c.category)).toEqual(all.filter(category => category !== Category.UNSPECIFIED))
  })

  it('suggests six emoji each, all of them drawn', () => {
    for (const { category, emoji } of NOTE_CATEGORIES) {
      const label = categoryLabel(category)
      expect(new Set(emoji).size, label).toBe(6)
      const missing = emoji.filter(each => !TWEMOJI_STEMS.has(twemojiStem(each)))
      expect(missing, label).toEqual([])
    }
  })
})

describe('categoryColor', () => {
  afterEach(() => setSeriesPalette(pugDataPalette('light')))

  const use = (polarity: Polarity, access?: AccessMode) =>
    setSeriesPalette(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity, access }).data)

  it('follows the theme', () => {
    use('light')
    const light = categoryColor(Category.RELEASE)
    use('dark')
    expect(categoryColor(Category.RELEASE)).not.toBe(light)
  })

  it("gives a note without a known category Other's", () => {
    expect(categoryColor(Category.UNSPECIFIED)).toBe(categoryColor(Category.OTHER))
    expect(categoryColor(99 as Category)).toBe(categoryColor(Category.OTHER))
  })

  // Fitted to the canvas, some of the palette's hues run together: amber and orange to 0.03, red and orange to 0.015
  // with the colourblind colours.
  it.each(POLARITIES.flatMap(polarity => ACCESS_MODES.map(access => [polarity, access] as const)))(
    'keeps the categories apart in %s, %o',
    (polarity, access) => {
      use(polarity, access)
      const colors = NOTE_CATEGORIES.map(c => fromHex(categoryColor(c.category)))
      const gaps = colors.flatMap((a, i) => colors.slice(i + 1).map(b => deltaE(a, b)))
      expect(Math.min(...gaps)).toBeGreaterThan(0.045)
    },
  )
})
