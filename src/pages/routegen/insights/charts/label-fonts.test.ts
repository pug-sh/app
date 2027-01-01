import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { LANGUAGES, type Language } from '@/lib/languages'
import { widthsIn } from '@/test/font-file'
import { speak } from '@/test/speak'
import { TEXT_FONTS, type TextFont } from '@/theme/fonts'
import { formatValue } from '../value-format'
import { axisLabelWidth, formatAxisDate, yAxisLabelWidth } from './helpers'

// An axis is laid out by counting its labels' letters, before the font they're drawn in may have loaded, so every font a
// theme can name is held to that count: its real widths, and each rounded to a whole pixel, as Linux draws type at 12px.
const inPx = (id: TextFont) => {
  const glyph = widthsIn(id)
  const sum = (label: string, width: (letter: string) => number) => [...label].reduce((all, l) => all + width(l), 0)
  return (label: string) =>
    Math.max(
      sum(label, glyph),
      sum(label, letter => Math.round(glyph(letter))),
    )
}

// Whatever a tile's prefix is typed with.
const TYPED = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
const TYPED_IN_RUSSIAN = [...'абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ«»–']

// Every tick d3 can pick, up to a billion, in every format a tile has.
const STEPS = [0, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8, 9, 10, 11, 12, 14, 16, 18, 20, 25, 35, 45]
const TICKS = [0.001, 0.01, 0.1, 1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7].flatMap(size => STEPS.map(step => step * size))
const FORMATS = Object.values(VisualizationOptions_YAxisFormat).filter(kind => typeof kind === 'number')
const yLabels = () =>
  new Set(
    FORMATS.flatMap(kind => TICKS.flatMap(tick => [tick, -tick]).map(tick => formatValue(tick, { kind }, 'short'))),
  )

// A leap year's days, each hour of one, and its months.
const days = Array.from({ length: 366 }, (_, day) => new Date(Date.UTC(2028, 0, 1 + day, day % 24)))
const xLabels = () =>
  new Set(
    days.flatMap(day => [
      formatAxisDate(day, Granularity.DAY, 'UTC'),
      formatAxisDate(day, Granularity.HOUR, 'UTC'),
      formatAxisDate(day, Granularity.HOUR, 'UTC', true),
      formatAxisDate(day, Granularity.MONTH, 'UTC'),
    ]),
  )

const EVERY_LANGUAGE = Object.keys(LANGUAGES) as Language[]

describe.each(Object.keys(TEXT_FONTS) as TextFont[])('labels in %s', id => {
  const width = inPx(id)

  it.each(EVERY_LANGUAGE)('fit the column the y axis counts for them in %s, or are cut off', language => {
    speak(language)
    const labels = yLabels()
    expect(labels.size).toBeGreaterThan(1000)
    for (const label of labels) expect(width(label), label).toBeLessThanOrEqual(yAxisLabelWidth(label, id))
    // One left out counts as 16px, which leaves the plot less room. A Chinese one needs no measuring: it is 12px.
    const letters = new Set([...labels].join('').match(/\p{L}/gu))
    for (const letter of letters) expect(yAxisLabelWidth(letter, id), letter).toBeLessThan(14)
  })

  it('count no typed character narrower than it is drawn', () => {
    for (const letter of [...TYPED, ...TYPED_IN_RUSSIAN])
      expect(width(letter), letter).toBeLessThanOrEqual(yAxisLabelWidth(letter, id))
  })

  // An em a letter would be safe too, and would leave the plot no room.
  it('count a Russian letter as no wider than the widest one drawn', () => {
    for (const letter of TYPED_IN_RUSSIAN) expect(yAxisLabelWidth(letter, id), letter).toBeLessThan(14)
  })

  // pickAxisTicks keeps 16px between two labels, as axisLabelWidth counts them. A Chinese month goes the furthest over:
  // beside its two wide letters it is all digits, with no space or colon to make up for them.
  it.each(EVERY_LANGUAGE)('leave most of the gap between two dates in %s', language => {
    speak(language)
    const labels = xLabels()
    expect(labels.size).toBeGreaterThan(700)
    for (const label of labels) expect(width(label) - axisLabelWidth(label), label).toBeLessThanOrEqual(3)
  })
})

it('counts Inter’s narrow 1, and one width for every digit in any other font', () => {
  expect(yAxisLabelWidth('1,111')).toBe(5 + 3.5 + 15)
  expect(yAxisLabelWidth('1,111', 'inter')).toBe(5 + 3.5 + 15)
  expect(yAxisLabelWidth('1,111', 'source-serif-4')).toBe(8 + 4 + 24)
})
