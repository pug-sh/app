import type { Font } from 'fontkit'
import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { fontAt } from '@/test/font-file'
import { TEXT_FONTS, type TextFont } from '@/theme/fonts'
import { formatValue } from '../value-format'
import { AXIS_LABEL_PX_PER_CHAR, formatAxisDate, yAxisLabelWidth } from './helpers'

// An axis is laid out by counting its labels' letters, before the font they're drawn in may have loaded, so every font a
// theme can name is held to that count: its real widths, and each rounded to a whole pixel, as Linux draws type at 12px.
const inPx = (id: TextFont) => {
  // The rupee and euro signs are in the second file.
  const files: Font[] = [fontAt(id), fontAt(id, { subset: 'latin-ext' })]
  const widths = new Map<string, number>()
  const glyph = (letter: string) => {
    const known = widths.get(letter)
    if (known !== undefined) return known
    const font = files.find(file => file.hasGlyphForCodePoint(letter.codePointAt(0) ?? 0)) ?? files[0]
    const px = (font.layout(letter).advanceWidth / font.unitsPerEm) * 12
    widths.set(letter, px)
    return px
  }
  const sum = (label: string, width: (letter: string) => number) => [...label].reduce((all, l) => all + width(l), 0)
  return (label: string) =>
    Math.max(
      sum(label, glyph),
      sum(label, letter => Math.round(glyph(letter))),
    )
}

// Whatever a tile's prefix or an event's name is typed with, and the ellipsis a cut name ends in.
const TYPED = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), '…']

// Every tick d3 can pick, up to a billion, in every format a tile has.
const STEPS = [0, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8, 9, 10, 11, 12, 14, 16, 18, 20, 25, 35, 45]
const TICKS = [0.001, 0.01, 0.1, 1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7].flatMap(size => STEPS.map(step => step * size))
const FORMATS = Object.values(VisualizationOptions_YAxisFormat).filter(kind => typeof kind === 'number')
const Y_LABELS = new Set(
  FORMATS.flatMap(kind => TICKS.flatMap(tick => [tick, -tick]).map(tick => formatValue(tick, { kind }, 'short'))),
)

// A leap year's days, each hour of one, and its months.
const days = Array.from({ length: 366 }, (_, day) => new Date(Date.UTC(2028, 0, 1 + day, day % 24)))
const X_LABELS = new Set(
  days.flatMap(day => [
    formatAxisDate(day, Granularity.DAY, 'UTC'),
    formatAxisDate(day, Granularity.HOUR, 'UTC'),
    formatAxisDate(day, Granularity.HOUR, 'UTC', true),
    formatAxisDate(day, Granularity.MONTH, 'UTC'),
  ]),
)

describe.each(Object.keys(TEXT_FONTS) as TextFont[])('labels in %s', id => {
  const width = inPx(id)

  it('fit the column the y axis counts for them, or their first letters are cut off', () => {
    expect(Y_LABELS.size).toBeGreaterThan(1000)
    for (const label of Y_LABELS) expect(width(label), label).toBeLessThanOrEqual(yAxisLabelWidth(label, id))
  })

  it('count no typed character narrower than it is drawn', () => {
    for (const letter of TYPED) expect(width(letter), letter).toBeLessThanOrEqual(yAxisLabelWidth(letter, id))
  })

  // pickAxisTicks keeps 16px between two labels counted at 7px a letter.
  it('leave most of the gap between two dates', () => {
    expect(X_LABELS.size).toBeGreaterThan(700)
    for (const label of X_LABELS) expect(width(label) - label.length * AXIS_LABEL_PX_PER_CHAR, label).toBeLessThan(2)
  })
})

it('counts Inter’s narrow 1, and one width for every digit in any other font', () => {
  expect(yAxisLabelWidth('1,111')).toBe(5 + 3.5 + 15)
  expect(yAxisLabelWidth('1,111', 'inter')).toBe(5 + 3.5 + 15)
  expect(yAxisLabelWidth('1,111', 'source-serif-4')).toBe(8 + 4 + 24)
})
