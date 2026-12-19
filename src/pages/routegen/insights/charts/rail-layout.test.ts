import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { chipWidth, layoutRail, type RailChip, railHeight, stackOrder } from './rail-layout'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const T0 = Date.parse('2026-05-01T00:00:00Z')
const hoursIn = (h: number) => new Date(T0 + h * HOUR_MS)

// 10 px an hour.
const x = (t: Date) => ((t.getTime() - T0) / HOUR_MS) * 10
const at = (h: number, origin = Origin.PERSON, id = `n${h}`) => ({
  note: create(AnnotationSchema, { id, origin, startTime: timestampFromMs(T0 + h * HOUR_MS) }),
  at: hoursIn(h),
})
const rightOf = ({ left, notes }: RailChip) => left + chipWidth(notes.length)

describe('layoutRail', () => {
  it('merges markers under 28 px apart, drawn at the first', () => {
    const chips = layoutRail([at(0), at(2), at(4)], x, 800)
    expect(chips.map(c => [c.x, c.notes.length])).toEqual([
      [0, 2],
      [40, 1],
    ])
  })

  // 28 px apart is a marker's width, so two markers there touch and neither hides the other.
  it('keeps markers 28 px apart on their own', () => {
    expect(layoutRail([at(0), at(2.8)], x, 800).map(c => c.x)).toEqual([0, 28])
  })

  // A marker, and the count that stands out to its right once it holds more than one note.
  it.each([
    [1, 28],
    [2, 39],
    [1000, 39],
  ])('draws %i notes %i px wide', (notes, width) => expect(chipWidth(notes)).toBe(width))

  it('merges a marker that one with a count would cover', () => {
    const chips = layoutRail([at(0), at(1), at(3), at(7)], x, 800)
    expect(chips.map(c => [c.x, c.notes.length])).toEqual([
      [0, 3],
      [70, 1],
    ])
  })

  // Centred on its first note, but its count stands out to the right, where a tile would cut it off.
  it('moves a marker with a count at the end of the plot left, onto the marker before it', () => {
    const apart = layoutRail([at(25), at(29.5), at(29.9)], x, 300)
    expect(apart.map(c => [c.x, c.left, rightOf(c)])).toEqual([
      [250, 236, 264],
      [295, 270, 309],
    ])

    const merged = layoutRail([at(26.5), at(29.5), at(29.9)], x, 300)
    expect(merged.map(c => [c.x, c.left, c.notes.length])).toEqual([[265, 251, 3]])
  })

  // As all the notes on one bar do.
  it('runs a chip from its earliest note to its latest, though they share a place', () => {
    const [{ first, last }] = layoutRail([at(5), at(2), at(9)], () => 100, 300)
    expect([first, last]).toEqual([hoursIn(2), hoursIn(9)])
  })

  it('stacks people before pug, latest first', () => {
    const notes = [at(0, Origin.BURST, 'b'), at(0.5, Origin.PERSON, 'p1'), at(0.2, Origin.PERSON, 'p2')]
    const [chip] = layoutRail(notes, x, 800)
    expect(chip.notes.map(n => n.id)).toEqual(['p1', 'p2', 'b'])
  })

  it("stacks the chart's own notes before another chart's", () => {
    const notes = [at(0, Origin.BURST, 'own'), at(0.5, Origin.PERSON, 'other')]
    const [chip] = layoutRail(notes, x, 800, new Set(['other']))
    expect(chip.notes.map(n => n.id)).toEqual(['own', 'other'])
  })

  it('clamps to the plot', () => {
    expect(layoutRail([at(47.99)], x, 300)[0].x).toBe(300)
  })

  it('draws a year of daily notes clear of each other on a 300 px plot, and inside it', () => {
    const notes = Array.from({ length: 365 }, (_, d) => at(d * 24, Origin.PERSON, `d${d}`))
    const perDay = (t: Date) => ((t.getTime() - T0) / DAY_MS) * (300 / 365)
    const chips = layoutRail(notes, perDay, 300)
    expect(chips.length).toBeGreaterThan(2)
    chips.slice(1).forEach((c, i) => {
      expect(c.left).toBeGreaterThanOrEqual(rightOf(chips[i]))
    })
    expect(rightOf(chips[chips.length - 1])).toBeLessThanOrEqual(309)
    expect(chips.reduce((n, c) => n + c.notes.length, 0)).toBe(365)
  })
})

// 4 px over the lanes, and 6 for each, up to the four drawn.
describe('railHeight', () => {
  it.each([
    [0, 10],
    [1, 10],
    [2, 16],
    [4, 28],
    [9, 28],
  ])('holds %i lanes in %i px', (lanes, height) => expect(railHeight(lanes)).toBe(height))
})

describe('stackOrder', () => {
  it('puts the note written last first when two start together', () => {
    const written = (id: string, h: number) =>
      create(AnnotationSchema, {
        id,
        origin: Origin.PERSON,
        startTime: timestampFromMs(T0),
        createTime: timestampFromMs(T0 + h * HOUR_MS),
      })
    expect([written('old', 1), written('new', 2)].sort(stackOrder(new Set())).map(n => n.id)).toEqual(['new', 'old'])
  })
})
