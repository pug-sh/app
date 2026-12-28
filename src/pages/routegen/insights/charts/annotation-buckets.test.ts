import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { bucketNotes, cutToChart, placeNotes } from './annotation-buckets'

// Daily buckets in Asia/Kolkata, whose days start at 18:30 UTC.
const STARTS = [new Date('2026-05-11T18:30:00Z'), new Date('2026-05-12T18:30:00Z'), new Date('2026-05-13T18:30:00Z')]
const WINDOW_END = new Date('2026-05-14T18:30:00Z')

const note = (id: string, start: string, end?: string) =>
  create(AnnotationSchema, {
    id,
    text: id,
    origin: end ? Origin.BURST : Origin.PERSON,
    startTime: timestampFromDate(new Date(start)),
    endTime: end ? timestampFromDate(new Date(end)) : undefined,
  })

// The bucket bucketNotes puts n in, or undefined when it puts n nowhere.
const bucketOf = (n: Annotation) => {
  for (const [start, notes] of bucketNotes(STARTS, WINDOW_END, [n])) {
    if (notes.includes(n)) return STARTS.findIndex(s => s.getTime() === start)
  }
  return undefined
}

describe('bucketNotes', () => {
  it.each([
    ['inside the second bucket', '2026-05-12T19:00:00Z', 1],
    ['a minute before the second bucket', '2026-05-12T18:29:00Z', 0],
    ['before the first bucket', '2026-05-11T18:00:00Z', undefined],
    ['at the end of the window', '2026-05-14T18:30:00Z', undefined],
  ])('puts a note %s in bucket %s', (_, start, want) => {
    expect(bucketOf(note('n', start))).toBe(want)
  })

  it('puts a burst note in the bucket its start is in', () => {
    expect(bucketOf(note('b', '2026-05-12T19:00:00Z', '2026-05-12T19:30:00Z'))).toBe(1)
  })

  it('keeps the notes of a bucket in start-time order', () => {
    const later = note('later', '2026-05-12T21:00:00Z')
    const earlier = note('earlier', '2026-05-12T20:00:00Z')
    expect(
      bucketNotes(STARTS, WINDOW_END, [later, earlier])
        .get(STARTS[1].getTime())
        ?.map(n => n.id),
    ).toEqual(['earlier', 'later'])
  })
})

describe('a bucket, as much of it as its chart counts', () => {
  const at = (time: string) => new Date(`2026-05-02T${time}:00Z`)
  const bucket = { start: at('10:00'), end: at('11:00') }

  it.each([
    ['is whole inside the window', at('08:00'), at('12:00'), at('10:00'), at('11:00')],
    ['starts where the window does', at('10:20'), at('12:00'), at('10:20'), at('11:00')],
    ['ends where the window does, as the last one', at('08:00'), at('10:25'), at('10:00'), at('10:25')],
    ['is whole where the window ends with it', at('08:00'), at('11:00'), at('10:00'), at('11:00')],
    // The chart keeps its last answer up while the next window's loads.
    ["is whole under another window's", at('14:00'), at('18:00'), at('10:00'), at('11:00')],
  ])('%s', (_name, from, to, start, end) => {
    expect(cutToChart(bucket, { from, to })).toEqual({ from: start, to: end })
  })
})

describe('placeNotes', () => {
  const HOUR_MS = 3_600_000
  // An hour of May 1, or of a day after it, in UTC.
  const hour = (h: number) => new Date(Date.UTC(2026, 4, 1) + h * HOUR_MS)
  // May 1 to 4, a bucket a day.
  const DAYS = [0, 1, 2, 3].map(day => ({ start: hour(24 * day), end: hour(24 * (day + 1)) }))
  const NOW = hour(1000)

  const at = (id: string, from: number, to?: number, fields?: MessageInitShape<typeof AnnotationSchema>) =>
    create(AnnotationSchema, {
      id,
      origin: Origin.PERSON,
      startTime: timestampFromDate(hour(from)),
      endTime: to === undefined ? undefined : timestampFromDate(hour(to)),
      ...fields,
    })
  const place = (
    notes: Annotation[],
    { buckets = DAYS, end = hour(96), now = NOW, wholeBuckets = false, muted = new Set<string>() } = {},
  ) => placeNotes(notes, buckets, end, { now, wholeBuckets, muted })
  // A bar as its first hour, its last and its lane.
  const spans = (placed: ReturnType<typeof place>) =>
    placed.bars.map(({ start, end, lane }) =>
      [+start, +end, lane].map((ms, i) => (i < 2 ? (ms - +hour(0)) / HOUR_MS : ms)),
    )

  it('puts a point at its start, and one outside the window nowhere', () => {
    const { chips, bars } = place([at('before', -0.1), at('first', 0), at('last', 95.9), at('after', 96)])
    expect(chips.map(({ note, at }) => [note.id, at])).toEqual([
      ['first', hour(0)],
      ['last', hour(95.9)],
    ])
    expect(bars).toEqual([])
  })

  it('leaves out a note with no time', () => {
    expect(place([create(AnnotationSchema, { id: 'n' })]).chips).toEqual([])
  })

  it('gives a range a chip at its start and a bar to its end', () => {
    const placed = place([at('a', 30, 80)])
    expect(placed.chips.map(chip => [chip.at, chip.brief, chip.startedBefore])).toEqual([[hour(30), false, false]])
    expect(placed.bars).toMatchObject([
      { start: hour(30), end: hour(80), lane: 0, hasBand: true, startedBefore: false, continues: false },
    ])
    expect([placed.lanes, placed.whole]).toEqual([1, []])
  })

  // At the edges of the window, and a minute past them.
  it.each([
    ['from its start', 0, 48, { startedBefore: false, continues: false }],
    ['from before it', -1 / 60, 48, { startedBefore: true, continues: false }],
    ['to its end', 48, 96, { startedBefore: false, continues: false }],
    ['to after it', 48, 96 + 1 / 60, { startedBefore: false, continues: true }],
  ])('says whether a range goes past the window: %s', (_, from, to, edges) => {
    const { bars, chips } = place([at('a', from, to)])
    expect(bars).toMatchObject([edges])
    expect([bars[0].start, bars[0].end]).toEqual([hour(Math.max(from, 0)), hour(Math.min(to, 96))])
    expect(chips).toMatchObject([{ at: hour(Math.max(from, 0)), startedBefore: edges.startedBefore }])
  })

  // As "Last week" and every other closed preset ends.
  it('takes a window that ends a millisecond before midnight for one that ends at it', () => {
    const end = new Date(+hour(96) - 1)
    expect(place([at('a', 48, 96)], { end }).bars).toMatchObject([{ continues: false }])
    expect(place([at('a', 0, 96)], { end }).whole).toHaveLength(1)
  })

  it('keeps a range over the whole window off the rail', () => {
    const notes = [at('exactly', 0, 96), at('more', -30, 300), at('less', 1, 96)]
    const { whole, chips, bars } = place(notes)
    expect(whole.map(({ id }) => id)).toEqual(['exactly', 'more'])
    expect(chips.map(({ note }) => note.id)).toEqual(['less'])
    expect(bars).toHaveLength(1)
  })

  it('has no bar for a range shorter than a bucket', () => {
    const { chips, bars, lanes } = place([at('hours', 30, 53.9), at('day', 30, 54)])
    expect(chips.map(({ note, brief }) => [note.id, brief])).toEqual([
      ['hours', true],
      ['day', false],
    ])
    expect(bars.map(({ note }) => note.id)).toEqual(['day'])
    expect(lanes).toBe(1)
  })

  // The bucket it starts in says what a bucket is: the day the clocks go back has 25 hours.
  it('measures a range by the bucket it starts in', () => {
    const buckets = [
      { start: hour(0), end: hour(25) },
      { start: hour(25), end: hour(49) },
      { start: hour(49), end: hour(73) },
    ]
    const { bars } = place([at('long day', 0, 24.5), at('next day', 25, 49.5)], { buckets, end: hour(73) })
    expect(bars.map(({ note }) => note.id)).toEqual(['next day'])
  })

  it('brings in a range from before the window, however little of it is left', () => {
    const { chips, bars } = place([at('long', -100, 1), at('short', -1, 1), at('over', -100, 0)])
    expect(chips.map(({ note, at, brief, startedBefore }) => [note.id, at, brief, startedBefore])).toEqual([
      ['long', hour(0), false, true],
      ['short', hour(0), true, true],
    ])
    expect(bars.map(({ note }) => note.id)).toEqual(['long'])
  })

  describe('an ongoing note', () => {
    const ONGOING = at('a', 30, undefined, { ongoing: true })

    it('runs to now, and is no longer than that', () => {
      expect(spans(place([ONGOING], { now: hour(70) }))).toEqual([[30, 70, 0]])
      expect(place([ONGOING], { now: hour(40) }).chips).toMatchObject([{ brief: true }])
    })

    // A live window ends at the minute its page was opened, so now is a little past it.
    it('goes on past a window that is over, but not past a live one', () => {
      const live = { end: hour(80), now: hour(80.1) }
      expect(place([ONGOING], live).bars).toMatchObject([{ end: hour(80), continues: false }])
      expect(place([ONGOING], { ...live, now: hour(96) }).bars).toMatchObject([{ end: hour(80), continues: true }])
      expect(place([at('b', -5, undefined, { ongoing: true })], live).whole).toHaveLength(1)
    })

    it('is live only where now is in the window', () => {
      const live = { end: hour(80), now: hour(80.1) }
      expect(place([ONGOING, at('over', 30, 80)], live).bars).toMatchObject([{ live: true }, { live: false }])
      expect(place([ONGOING], { ...live, now: hour(96) }).bars).toMatchObject([{ live: false }])
    })

    it('is live from its start, on the chip alone while that is shorter than a bucket', () => {
      expect(place([ONGOING], { now: hour(40) })).toMatchObject({ chips: [{ brief: true, live: true }], bars: [] })
      expect(place([ONGOING], { now: hour(29) }).chips).toMatchObject([{ brief: true, live: false }])
    })
  })

  describe('on a chart of bars', () => {
    const bars = { wholeBuckets: true }

    // A person's range is over at its end, and a burst still on.
    it('takes whole buckets, from the one it starts in to the last one it is on in', () => {
      expect(spans(place([at('a', 30, 72)], bars))).toEqual([[24, 72, 0]])
      expect(spans(place([at('a', 30, 72.1)], bars))).toEqual([[24, 96, 0]])
      expect(spans(place([at('a', 30, 72, { origin: Origin.BURST })], bars))).toEqual([[24, 96, 0]])
      expect(spans(place([at('a', -30, 300), at('b', -30, 72)], bars))).toEqual([[0, 72, 0]])
    })

    it('has two ranges cross on the bar they share', () => {
      const notes = [at('a', 0, 36), at('b', 36, 72)]
      expect(place(notes).bars.map(({ lane, hasBand }) => [lane, hasBand])).toEqual([
        [0, true],
        [0, true],
      ])
      expect(place(notes, bars).bars.map(({ lane, hasBand }) => [lane, hasBand])).toEqual([
        [0, false],
        [1, false],
      ])
    })
  })

  it('has a band for a range that crosses no other', () => {
    const { bars } = place([at('a', 0, 40), at('b', 30, 60), at('c', 60, 90)])
    expect(bars.map(({ note, hasBand }) => [note.id, hasBand])).toEqual([
      ['a', false],
      ['b', false],
      ['c', true],
    ])
  })

  it("has none for another chart's range, which takes none from the one it crosses", () => {
    const { bars } = place([at('own', 0, 40), at('other', 30, 60)], { muted: new Set(['other']) })
    expect(bars.map(({ note, hasBand }) => [note.id, hasBand])).toEqual([
      ['own', true],
      ['other', false],
    ])
  })

  it('has four lanes at most, the last one shared', () => {
    const { bars, lanes } = place(['a', 'b', 'c', 'd', 'e'].map((id, i) => at(id, i, 90)))
    expect(bars.map(({ lane }) => lane)).toEqual([0, 1, 2, 3, 3])
    expect(lanes).toBe(4)
  })

  // A page keeps its last result on screen while the next one loads, so the notes can be another window's.
  it('places nothing that is not in the buckets it is given', () => {
    const notes = [at('point', 300), at('range', 300, 400), at('earlier', -300, -200)]
    expect(place(notes, { end: hour(500) })).toEqual({ chips: [], bars: [], whole: [], lanes: 0 })
    expect(place(notes, { buckets: [], end: hour(500) }).chips).toEqual([])
    expect(place([at('long', -300, 300)], { end: hour(-10) }).whole).toEqual([])
  })
})
