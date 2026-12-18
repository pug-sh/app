import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { chipWidth, layoutRail, type RailChip, stackOrder } from './rail-layout'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const T0 = Date.parse('2026-05-01T00:00:00Z')
const FROM = new Date(T0)
const hoursIn = (h: number) => new Date(T0 + h * HOUR_MS)

// 10 px an hour.
const x = (t: Date) => ((t.getTime() - T0) / HOUR_MS) * 10
const at = (h: number, origin = Origin.PERSON, id = `n${h}`) =>
  create(AnnotationSchema, { id, origin, startTime: timestampFromMs(T0 + h * HOUR_MS) })
const rightOf = ({ left, notes }: RailChip) => left + chipWidth(notes.length)

describe('layoutRail', () => {
  it('merges chips under 24 px apart, drawn at the first', () => {
    const chips = layoutRail([at(0), at(2), at(4)], x, 800, FROM, hoursIn(24))
    expect(chips.map(c => [c.x, c.notes.length])).toEqual([
      [0, 2],
      [40, 1],
    ])
  })

  // 24 px apart is a chip's width, so two chips there touch and neither hides the other.
  it('keeps chips 24 px apart on their own', () => {
    expect(layoutRail([at(0), at(2.4)], x, 800, FROM, hoursIn(24)).map(c => c.x)).toEqual([0, 24])
  })

  // Up to three faces 8 px apart, then a count.
  it.each([
    [1, 24],
    [2, 32],
    [3, 40],
    [5, 60],
    [1000, 76],
  ])('draws %i notes %i px wide', (notes, width) => expect(chipWidth(notes)).toBe(width))

  it('merges a chip that a stack would cover', () => {
    const chips = layoutRail([at(0), at(1), at(3), at(7)], x, 800, FROM, hoursIn(24))
    expect(chips.map(c => [c.x, c.notes.length])).toEqual([
      [0, 3],
      [70, 1],
    ])
  })

  // Centred on its note, but a stack grows to the right, where a tile would cut its count off.
  it('moves a stack at the end of the plot left, onto the chip before it', () => {
    const apart = layoutRail([at(26.5), at(29.5), at(29.9)], x, 300, FROM, hoursIn(48))
    expect(apart.map(c => [c.x, c.left, rightOf(c)])).toEqual([
      [265, 253, 277],
      [295, 280, 312],
    ])

    const crowded = [at(25), at(27.5), at(29), at(29.5), at(29.8), at(29.9)]
    const merged = layoutRail(crowded, x, 300, FROM, hoursIn(48))
    expect(merged.map(c => [c.x, c.left, c.notes.length])).toEqual([[250, 238, 6]])
  })

  // As all the notes on one bar do.
  it('runs a chip from its earliest note to its latest, though they share a place', () => {
    const [{ first, last }] = layoutRail([at(5), at(2), at(9)], () => 100, 300, FROM, hoursIn(24))
    expect([first, last]).toEqual([hoursIn(2), hoursIn(9)])
  })

  it('stacks people before pug, latest first', () => {
    const notes = [at(0, Origin.BURST, 'b'), at(0.5, Origin.PERSON, 'p1'), at(0.2, Origin.PERSON, 'p2')]
    const [chip] = layoutRail(notes, x, 800, FROM, hoursIn(24))
    expect(chip.notes.map(n => n.id)).toEqual(['p1', 'p2', 'b'])
  })

  // The window's start is inclusive and its end exclusive, as the read's are.
  it('keeps notes inside the window only', () => {
    const chips = layoutRail([at(-1), at(0), at(48)], x, 800, FROM, hoursIn(48))
    expect(chips.map(c => [c.x, c.notes[0].id])).toEqual([[0, 'n0']])
  })

  it('leaves out a note with no time', () => {
    expect(layoutRail([create(AnnotationSchema, { id: 'n' })], x, 800, FROM, hoursIn(48))).toEqual([])
  })

  it('clamps to the plot', () => {
    expect(layoutRail([at(47.99)], x, 300, FROM, hoursIn(48))[0].x).toBe(300)
  })

  it('draws a year of daily notes clear of each other on a 300 px plot, and inside it', () => {
    const notes = Array.from({ length: 365 }, (_, d) => at(d * 24, Origin.PERSON, `d${d}`))
    const perDay = (t: Date) => ((t.getTime() - T0) / DAY_MS) * (300 / 365)
    const chips = layoutRail(notes, perDay, 300, FROM, new Date(T0 + 365 * DAY_MS))
    expect(chips.length).toBeGreaterThan(2)
    chips.slice(1).forEach((c, i) => {
      expect(c.left).toBeGreaterThanOrEqual(rightOf(chips[i]))
    })
    expect(rightOf(chips[chips.length - 1])).toBeLessThanOrEqual(312)
    expect(chips.reduce((n, c) => n + c.notes.length, 0)).toBe(365)
  })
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
    expect([written('old', 1), written('new', 2)].sort(stackOrder).map(n => n.id)).toEqual(['new', 'old'])
  })
})
