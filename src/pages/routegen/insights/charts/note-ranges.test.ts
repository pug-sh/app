import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  activeRanges,
  assignLanes,
  endPreset,
  formatSpan,
  noteShape,
  noteSpan,
  RANGE_MAX_MS,
  rangeError,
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

  // 25 hours, 23 hours, and a week and an hour. The last one's midnight the clocks skip.
  it.each([
    ['day', 'America/New_York', '2025-11-02T04:00:00Z', '2025-11-03T05:00:00Z'],
    ['day', 'America/New_York', '2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'],
    ['week', 'America/New_York', '2026-10-28T13:00:00Z', '2026-11-04T14:00:00Z'],
    ['day', 'America/Santiago', '2026-09-05T04:00:00Z', '2026-09-06T04:00:00Z'],
  ] as const)('steps a %s on the calendar of %s from %s', (preset, timeZone, from, end) =>
    expect(endPreset(new Date(from), preset, timeZone, NOW).end).toEqual(new Date(end)),
  )
})

describe('rangeError', () => {
  it.each([
    [-60_000, 'A range lasts at least a minute.'],
    [59_999, 'A range lasts at least a minute.'],
    [60_000, undefined],
    [RANGE_MAX_MS, undefined],
    [RANGE_MAX_MS + 1, 'A range can last at most 400 days.'],
  ])('says of %d ms %j', (ms, error) => expect(rangeError(new Date(0), new Date(ms))).toBe(error))
})

describe('assignLanes', () => {
  it('gives overlapping ranges lanes, then +N', () => {
    const ranges = [range('a', 1, 5), range('b', 2, 6), range('c', 3, 7), range('d', 4, 8), range('e', 5, 9)]
    const lanes = [
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
      ['e', 0],
    ]
    expect([...assignLanes(ranges, NOW)]).toEqual(lanes)
    // In whichever order they come.
    expect([...assignLanes(ranges.toReversed(), NOW)]).toEqual(lanes)
  })

  it('has every range past the third lane share one', () => {
    const ranges = ['a', 'b', 'c', 'd', 'e'].map(id => range(id, 1, 5))
    expect([...assignLanes(ranges, NOW).values()]).toEqual([0, 1, 2, 3, 3])
  })

  it('keeps the lane of an ongoing note until now', () => {
    const ranges = [ongoing('a', 1), range('b', 200, 201), range('c', 400, 401)]
    expect([...assignLanes(ranges, NOW).values()]).toEqual([0, 1, 0])
  })
})

describe('activeRanges', () => {
  const during = (n: ReturnType<typeof note>) =>
    [8, 9, 10, 11].filter(h => activeRanges([n], hour(h), hour(h + 1), hour(10.5)).length > 0)

  it.each([
    ['a range before its end', range('a', 9, 10), [9]],
    ['a burst at its end', burst('a', 9, 10), [9, 10]],
    ['an ongoing note until now', ongoing('a', 9), [9, 10]],
    ['a range over every bucket', range('a', 0, 20), [8, 9, 10, 11]],
  ])('has %s', (_, n, buckets) => expect(during(n)).toEqual(buckets))
})
