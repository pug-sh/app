import { describe, expect, it } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { buildCandles, candleGranularityFor } from './candlesticks'

const { HOUR, DAY, WEEK, MONTH } = Granularity

const every = (minutes: number, from: string, values: number[]) =>
  values.map((value, i) => ({ date: new Date(Date.parse(from) + i * minutes * 60_000), values: [value] }))
const until = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })
// Each candle's start, its first and last interval, and its first, highest, lowest and last value.
const drawn = (candles: ReturnType<typeof buildCandles>) =>
  candles.map(({ date, firstAt, lastAt, open, high, low, close }) => [
    ...[date, firstAt, lastAt].map(at => at.toISOString().slice(0, 16)),
    [open, high, low, close],
  ])

describe('buildCandles', () => {
  it("takes a day by the project's calendar, and of the hours that are over", () => {
    // Midnight in Kolkata, on December 5 and 6.
    const hours = every(60, '2026-12-04T18:30Z', [7, 3, 9, ...Array(20).fill(5), 4, 8, 6, 1])
    const candles = buildCandles(hours, DAY, 'Asia/Kolkata', until('2026-12-04T18:30Z', '2026-12-05T20:45Z'))
    expect(drawn(candles)).toEqual([
      ['2026-12-04T18:30', '2026-12-04T18:30', '2026-12-05T17:30', [7, 9, 3, 4]],
      ['2026-12-05T18:30', '2026-12-05T18:30', '2026-12-05T19:30', [8, 8, 6, 6]],
    ])
  })

  it('leaves out an interval that the range begins partway through', () => {
    const hours = every(60, '2026-12-05T05:00Z', [100, 2, 3])
    const candles = buildCandles(hours, DAY, 'UTC', until('2026-12-05T05:10Z', '2026-12-05T08:00Z'))
    expect(drawn(candles)).toEqual([['2026-12-05T00:00', '2026-12-05T06:00', '2026-12-05T07:00', [2, 3, 2, 3]]])
  })

  // An empty day of an average has no value. One of a count is a zero, and as real as any other.
  it('passes over days without a value, draws none for a week of them, and goes below zero', () => {
    const none = Number.NaN
    const days = every(1440, '2026-11-01T00:00Z', [none, -4, 0, 6, none, -9, none, ...Array(7).fill(none), 5])
    const candles = buildCandles(days, WEEK, 'UTC', until('2026-11-01T00:00Z', '2026-11-16T00:00Z'))
    expect(drawn(candles)).toEqual([
      ['2026-11-01T00:00', '2026-11-02T00:00', '2026-11-06T00:00', [-4, 6, -9, -9]],
      ['2026-11-15T00:00', '2026-11-15T00:00', '2026-11-15T00:00', [5, 5, 5, 5]],
    ])
  })

  it('starts a month on its first day, however long the one before', () => {
    const days = every(1440, '2026-02-27T00:00Z', [1, 2, 3, 4])
    const candles = buildCandles(days, MONTH, 'UTC', until('2026-02-27T00:00Z', '2026-03-03T00:00Z'))
    expect(drawn(candles)).toEqual([
      ['2026-02-01T00:00', '2026-02-27T00:00', '2026-02-28T00:00', [1, 2, 1, 2]],
      ['2026-03-01T00:00', '2026-03-01T00:00', '2026-03-02T00:00', [3, 4, 3, 4]],
    ])
  })

  // In New York the clocks go back on November 1, 2026, at 2:00, so the day has 25 hours and the hour from 1:00 is twice.
  it('takes a day of 25 hours as one, and an hour that comes twice as two', () => {
    const zone = 'America/New_York'
    const range = until('2026-11-01T04:00Z', '2026-11-02T05:00Z')
    const hours = every(60, '2026-11-01T04:00Z', [1, ...Array(23).fill(2), 3])
    expect(drawn(buildCandles(hours, DAY, zone, range))).toEqual([
      ['2026-11-01T04:00', '2026-11-01T04:00', '2026-11-02T04:00', [1, 3, 1, 3]],
    ])
    const minutes = every(30, '2026-11-01T05:00Z', [1, 2, 3, 4])
    expect(drawn(buildCandles(minutes, HOUR, zone, range))).toEqual([
      ['2026-11-01T05:00', '2026-11-01T05:00', '2026-11-01T05:30', [1, 2, 1, 2]],
      ['2026-11-01T06:00', '2026-11-01T06:00', '2026-11-01T06:30', [3, 4, 3, 4]],
    ])
  })
})

it('keeps the candles picked for as long as the server answers by what they are made of', () => {
  const over = (hours: number) => until('2026-12-01T00:00Z', new Date(Date.UTC(2026, 11, 1, hours)).toISOString())
  const drawnAs = (hours: number) =>
    ([HOUR, DAY, WEEK, MONTH] as const).map(picked => candleGranularityFor(picked, over(hours)))
  expect(drawnAs(6)).toEqual([HOUR, DAY, WEEK, MONTH])
  expect(drawnAs(7 * 24)).toEqual([DAY, DAY, WEEK, MONTH])
  expect(drawnAs(90 * 24)).toEqual([WEEK, WEEK, WEEK, MONTH])
})
