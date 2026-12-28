import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { speakTestLanguage } from '@/test/test-language'
import {
  assignLanes,
  endPreset,
  formatSpan,
  noteShape,
  noteSpan,
  RANGE_MAX_MS,
  rangeCapped,
  rangeError,
  rangesInto,
} from './note-ranges'

const NOW = new Date('2026-12-16T09:00:40Z')
// An hour of Dec 3, or of a day after it.
const hour = (h: number) => new Date(Date.UTC(2026, 11, 3) + h * 36e5)

const note = (id: string, from: number, fields?: MessageInitShape<typeof AnnotationSchema>) =>
  create(AnnotationSchema, { id, origin: Origin.PERSON, startTime: timestampFromDate(hour(from)), ...fields })
const range = (id: string, from: number, to: number) => note(id, from, { endTime: timestampFromDate(hour(to)) })
const burst = (id: string, from: number, to: number) =>
  note(id, from, { endTime: timestampFromDate(hour(to)), origin: Origin.BURST })
const ongoing = (id: string, from: number) => note(id, from, { ongoing: true })

describe('noteShape', () => {
  it.each([
    ['point', note('a', 9)],
    ['range', range('a', 9, 18)],
    ['range', burst('a', 9, 10)],
    ['ongoing', ongoing('a', 9)],
  ])('tells a %s', (shape, n) => expect(noteShape(n)).toBe(shape))
})

describe('noteSpan', () => {
  it('ends a range before its end, and a burst at it', () => {
    expect(noteSpan(range('a', 9, 18), NOW)).toEqual({ start: hour(9), end: hour(18), inclusive: false })
    expect(noteSpan(burst('a', 9, 10), NOW)).toEqual({ start: hour(9), end: hour(10), inclusive: true })
  })

  // Only a burst's end is an arrival; every other note pug writes ends as a person's range does.
  it("ends a traffic source's range before its end", () => {
    const source = note('a', 9, { endTime: timestampFromDate(hour(33)), origin: Origin.TRAFFIC_SOURCE })
    expect(noteSpan(source, NOW)).toEqual({ start: hour(9), end: hour(33), inclusive: false })
  })

  it('runs an ongoing note to now, and nowhere before it starts', () => {
    expect(noteSpan(ongoing('a', 9), NOW)).toEqual({ start: hour(9), end: NOW, inclusive: false })
    expect(noteSpan(ongoing('a', 9), hour(8)).end).toEqual(hour(9))
  })
})

describe('formatSpan', () => {
  it.each([
    [0, 'under a minute'],
    [59_999, 'under a minute'],
    [60_000, '1 minute'],
    [2_700_000, '45 minutes'],
    [3_600_000, '1 hour'],
    [4_800_000, '1 hour 20 minutes'],
    [82_800_000, '23 hours'],
    [6 * 864e5 + 9 * 36e5, '6 days 9 hours'],
    // Only the next unit down, never a later one.
    [864e5 + 59 * 60_000, '1 day'],
    [7 * 864e5 - 1, '6 days 23 hours'],
    [7 * 864e5, '7 days'],
    [RANGE_MAX_MS, '400 days'],
  ])('tells %d ms as %j', (ms, text) => expect(formatSpan(ms)).toBe(text))

  it('can be translated whole', () => {
    speakTestLanguage()
    const spans = [0, 80 * 60_000, 864e5 + 13 * 36e5].map(formatSpan)
    expect(spans.join('\n')).not.toMatch(/[a-z]/i)
  })
})

describe('endPreset', () => {
  const start = new Date('2026-12-03T03:30:00Z')

  it.each([
    ['hour', { end: new Date('2026-12-03T04:30:00Z'), ongoing: false }],
    ['day', { end: new Date('2026-12-04T03:30:00Z'), ongoing: false }],
    ['week', { end: new Date('2026-12-10T03:30:00Z'), ongoing: false }],
    // To the minute, as every time a person gives a note is.
    ['now', { end: new Date('2026-12-16T09:00:00Z'), ongoing: false }],
    ['ongoing', { ongoing: true }],
  ] as const)('ends a note by %s', (preset, end) => expect(endPreset(start, preset, 'Asia/Kolkata', NOW)).toEqual(end))

  // 25 hours, 23 hours, and a week and an hour. The clocks skip the midnight that the fourth ends at, and those that
  // the last two start from, whose days start at 01:00.
  it.each([
    ['day', 'America/New_York', '2025-11-02T04:00:00Z', '2025-11-03T05:00:00Z'],
    ['day', 'America/New_York', '2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'],
    ['week', 'America/New_York', '2026-10-28T13:00:00Z', '2026-11-04T14:00:00Z'],
    ['day', 'America/Santiago', '2026-09-05T04:00:00Z', '2026-09-06T04:00:00Z'],
    ['day', 'America/Havana', '2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'],
    ['week', 'Africa/Cairo', '2026-04-23T22:00:00Z', '2026-04-30T21:00:00Z'],
  ] as const)('steps a %s on the calendar of %s from %s', (preset, timeZone, from, end) =>
    expect(endPreset(new Date(from), preset, timeZone, NOW).end).toEqual(new Date(end)),
  )
})

describe('rangeError', () => {
  it.each([
    [-1, 'The end must be after the start.'],
    [0, 'A range lasts at least a minute.'],
    [59_999, 'A range lasts at least a minute.'],
    [60_000, undefined],
    [RANGE_MAX_MS, undefined],
    [RANGE_MAX_MS + 1, 'A range can last at most 400 days.'],
  ])('says of %d ms %j', (ms, error) => expect(rangeError(new Date(0), new Date(ms))).toBe(error))

  it.each([
    [RANGE_MAX_MS + 1, undefined],
    [59_999, 'A range lasts at least a minute.'],
  ])('says of %d ms %j where the 400 days hold not', (ms, error) =>
    expect(rangeError(new Date(0), new Date(ms), false)).toBe(error),
  )
})

describe('rangeCapped', () => {
  const start = new Date('2025-03-01T09:00:00Z')
  const later = new Date('2025-03-02T09:00:00Z')
  const end = new Date('2026-05-03T12:00:00Z')

  // As the server's trigger has it: a range set new or moved, unless an ongoing note ends from where it started.
  it.each<[string, { start: Date; end?: Date }, { start: Date; end?: Date; ongoing: boolean } | undefined, boolean]>([
    ['a new note', { start, end }, undefined, true],
    ['an edit that keeps both ends', { start, end }, { start, end, ongoing: false }, false],
    ['an ongoing note that ends', { start, end }, { start, ongoing: true }, false],
    ['an ongoing note that ends from another start', { start: later, end }, { start, ongoing: true }, true],
    ['an edit that moves the end', { start, end }, { start, end: later, ongoing: false }, true],
    ['an edit that moves the start', { start: later, end }, { start, end, ongoing: false }, true],
  ])('holds %s to 400 days: %j', (_name, span, stored, capped) => expect(rangeCapped(span, stored)).toBe(capped))
})

describe('assignLanes', () => {
  const span = (from: number, to: number) => ({ start: hour(from), end: hour(to) })
  const lanesOf = (spans: ReturnType<typeof span>[]) => {
    const lanes = assignLanes(spans)
    return spans.map(each => lanes.get(each))
  }

  it('gives overlapping ranges lanes, then +N', () => {
    const spans = [span(1, 5), span(2, 6), span(3, 7), span(4, 8), span(5, 9)]
    expect(lanesOf(spans)).toEqual([0, 1, 2, 3, 0])
    // In whichever order they come.
    expect(lanesOf(spans.toReversed())).toEqual([0, 3, 2, 1, 0])
  })

  it('has every range past the third lane share one', () => {
    expect(lanesOf([1, 2, 3, 4, 5].map(() => span(1, 5)))).toEqual([0, 1, 2, 3, 3])
  })
})

describe('rangesInto', () => {
  const into = (n: ReturnType<typeof note>) =>
    [8, 9, 10, 11].filter(h => rangesInto(hour(h), [n], hour(10.5)).length > 0)

  it.each([
    ['a range until its end', range('a', 8, 10), [9]],
    ['a burst at its end too', burst('a', 8, 10), [9, 10]],
    ['an ongoing note until now', ongoing('a', 8), [9, 10]],
    ['a range over every bucket', range('a', 0, 20), [8, 9, 10, 11]],
    ['no point', note('a', 8), []],
    ['no ongoing note that has yet to start', ongoing('a', 10.6), []],
  ])('has %s, but not where it starts', (_, n, buckets) => expect(into(n)).toEqual(buckets))
})
