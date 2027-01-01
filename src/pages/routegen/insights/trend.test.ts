import { afterEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ChartPoint } from './charts/types'
import { growthText, seriesTrends, trendBlockedReason, trendNeeds, wholeBuckets } from './trend'

const { DAY, WEEK, MONTH, HOUR, MINUTE, UNSPECIFIED } = Granularity

// The first of January 2024 was a Monday.
const at = (bucket: number, granularity = DAY) => {
  if (granularity === MONTH) return new Date(Date.UTC(2024, bucket, 1))
  if (granularity === HOUR) return new Date(Date.UTC(2024, 0, 1, bucket))
  return new Date(Date.UTC(2024, 0, 1 + bucket * (granularity === WEEK ? 7 : 1)))
}
const rows = (series: number[][], granularity = DAY): ChartPoint[] =>
  series[0].map((_, i) => ({ date: at(i, granularity), values: series.map(values => values[i]) }))
const trendOf = (values: number[], granularity = DAY, range?: TimeRange) =>
  seriesTrends(rows([values], granularity), granularity, 'UTC', range)[0]

// Ups and downs with no direction, the same on every run.
const NOISE = [3, -5, 2, 6, -4, -1, 5, -6, 1, 4, -3, -2, 6, -5, 2, 3, -6, 4, -1, 5, -4, 0, 3, -3, 6, -2, -5, 4]
const days = (count: number, value: (day: number) => number) =>
  Array.from({ length: count }, (_, day) => value(day) + NOISE[day % NOISE.length])
const shop = (day: number) => (day % 7 > 4 ? 150 : 100)

afterEach(() => vi.useRealTimers())

describe('seriesTrends', () => {
  it("takes a week's growth from the two ends of the line", () => {
    const climb = Array.from({ length: 28 }, (_, day) => 100 + day)
    const trend = trendOf(climb)
    expect(trend).toMatchObject({ from: at(0), to: at(27), clear: true })
    expect(trend?.start).toBeCloseTo(100)
    expect(trend?.end).toBeCloseTo(127)
    expect(trend?.growth).toBeCloseTo(1.27 ** (7 / 27) - 1)
  })

  it('takes it by the week from weeks, and by the month from months', () => {
    expect(trendOf([100, 110, 121, 133], WEEK)?.growth).toBeCloseTo(0.1, 2)
    expect(trendOf([100, 110, 121, 133], MONTH)?.growth).toBeCloseTo(0.1, 2)
  })

  it('takes busy weekends for no trend, and finds one through them', () => {
    const flat = trendOf(days(14, shop))
    expect(flat?.clear).toBe(false)
    expect((flat?.end ?? 0) / (flat?.start ?? 1)).toBeCloseTo(1, 1)

    const climb = trendOf(days(28, day => shop(day) * (1 + 0.005 * day)))
    expect(climb?.clear).toBe(true)
    expect(climb?.growth).toBeCloseTo(0.034, 2)
  })

  it('hardly moves for one odd day', () => {
    const odd = (day: number) => (day === 27 ? 200 : 0)
    const flat = trendOf(days(28, day => 100 + odd(day)))
    expect(flat?.clear).toBe(false)
    expect(flat?.end).toBeLessThan(103)

    const climb = trendOf(days(28, day => 100 + day + odd(day)))
    expect(climb?.clear).toBe(true)
    expect(climb?.growth).toBeCloseTo(trendOf(days(28, day => 100 + day))?.growth ?? 0, 2)
  })

  it('takes one step to a new level for no trend', () => {
    expect(trendOf(days(28, day => (day > 13 ? 140 : 100)))?.clear).toBe(false)
    expect(trendOf([100, 115, 175, 190], WEEK)?.clear).toBe(false)
    expect(trendOf([100, 120, 170, 190], WEEK)?.clear).toBe(true)
  })

  // A line takes two of its points, so four weeks leave two to judge it by, and three months leave one.
  it('asks more of four weeks and of three months', () => {
    const upAndDown = trendOf([100, 130, 120, 150], WEEK)
    expect(upAndDown?.clear).toBe(false)
    expect(upAndDown?.growth).toBeCloseTo(0.12, 2)
    expect(trendOf([100, 112, 118, 133], WEEK)?.clear).toBe(true)

    expect(trendOf([100, 130, 150], MONTH)?.clear).toBe(false)
    expect(trendOf([100, 120, 144], MONTH)?.clear).toBe(true)
  })

  it('asks no more of five weeks than of twelve', () => {
    expect(trendOf([100, 130, 120, 150, 145], WEEK)?.clear).toBe(true)
  })

  it('takes days that drift about for no trend', () => {
    const drift = [
      100, 103, 105, 101, 105, 103, 101, 99, 96, 95, 91, 95, 89, 88, 84, 92, 100, 99, 105, 100, 96, 95, 90, 85, 87, 83,
      85, 92,
    ]
    expect(trendOf(drift)?.clear).toBe(false)
  })

  it('takes days that are all the same for no trend', () => {
    expect(trendOf(Array(14).fill(0.1))?.clear).toBe(false)
    expect(trendOf(Array(14).fill(0))).toMatchObject({ clear: false, start: 0, end: 0 })
  })

  it('draws an event seen on one day in ten at its average, not at 0', () => {
    const trend = trendOf(Array.from({ length: 60 }, (_, day) => (day % 10 === 4 ? 5 : 0)))
    expect(((trend?.start ?? 0) + (trend?.end ?? 0)) / 2).toBeCloseTo(0.5)
  })

  it('gives no growth where the line starts at 0 or below', () => {
    const late = trendOf(Array.from({ length: 28 }, (_, day) => Math.max(0, day - 8) * 3))
    expect(late?.clear).toBe(true)
    expect(late?.start).toBeLessThan(0)
    expect(late?.growth).toBeUndefined()
  })

  it('leaves out a bucket still running, or cut short by the range', () => {
    const values = [...Array.from({ length: 14 }, (_, day) => 100 + day), 4]
    vi.useFakeTimers({ now: at(14).getTime() + 3_600_000 })
    const trend = trendOf(values)
    expect(trend?.to).toEqual(at(13))
    expect(trend?.end).toBeCloseTo(113)

    vi.setSystemTime(at(40))
    expect(trendOf(values)?.to).toEqual(at(14))
    expect(trendOf(values, DAY, { from: at(0), to: new Date(at(14).getTime() + 3_600_000) })?.to).toEqual(at(13))
  })

  // As in a year by days whose start can't be put on a whole one, or in weeks from the first of a month.
  it.each([
    [DAY, 15],
    [WEEK, 5],
  ])('leaves out a first bucket of %s that began before the range', (granularity, count) => {
    const values = [3, ...Array.from({ length: count - 1 }, (_, i) => 101 + i)]
    const range = { from: new Date(at(0).getTime() + 3_600_000), to: at(count, granularity) }
    const trend = trendOf(values, granularity, range)
    expect(trend).toMatchObject({ from: at(1, granularity), clear: true })
    expect(trend?.start).toBeCloseTo(101)
    expect(trendOf(values, granularity, { ...range, from: at(0) })?.from).toEqual(at(0))
    // Nor does it count among those that a line needs.
    expect(trendOf(values.slice(1), granularity, range)).toBeUndefined()
  })

  it.each([
    [DAY, 14],
    [WEEK, 4],
    [MONTH, 3],
  ])('needs enough whole buckets of %s: %s', (granularity, least) => {
    const climb = Array.from({ length: least }, (_, i) => 100 + i)
    expect(trendOf(climb, granularity)).toBeDefined()
    expect(trendOf(climb.slice(1), granularity)).toBeUndefined()
  })

  it('has no trend for hours', () => {
    expect(
      trendOf(
        Array.from({ length: 100 }, (_, i) => 100 + i),
        HOUR,
      ),
    ).toBeUndefined()
  })

  it('goes from the first bucket with a value to the last one, past those without', () => {
    const none = Number.NaN
    const values = [none, none, ...Array.from({ length: 16 }, (_, day) => 100 + day), none]
    values[9] = none
    const trend = trendOf(values)
    expect(trend).toMatchObject({ from: at(2), to: at(17), clear: true })
    expect(trend?.start).toBeCloseTo(100)
    expect(trend?.end).toBeCloseTo(115)

    // Fourteen days, thirteen of them with a value.
    expect(trendOf([none, ...Array.from({ length: 13 }, (_, day) => 100 + day)])).toBeUndefined()
  })

  it('tells each series apart', () => {
    const trends = seriesTrends(rows([days(28, day => 100 + 2 * day), days(28, () => 100)]), DAY, 'UTC', undefined)
    expect(trends.map(trend => trend?.clear)).toEqual([true, false])
  })
})

// A shared dashboard hands its tiles an unset granularity until somebody picks one, and the server draws days.
it('reads an unset granularity as days', () => {
  vi.useFakeTimers({ now: at(29).getTime() + 9 * 3_600_000 })
  const points = rows([days(30, day => (day === 29 ? 20 : shop(day) * (1 + 0.01 * day)))])
  const byDay = seriesTrends(points, DAY, 'UTC', undefined)
  expect(byDay[0]).toMatchObject({ to: at(28), clear: true })
  expect(seriesTrends(points, UNSPECIFIED, 'UTC', undefined)).toEqual(byDay)
  expect(wholeBuckets(points, UNSPECIFIED, 'UTC', undefined)).toHaveLength(29)
})

it('takes the whole buckets of a chart', () => {
  const points = rows([[1, 2, 3]])
  const [first, second, third] = points
  const after = (day: number) => new Date(at(day).getTime() + 1)
  expect(wholeBuckets(points, DAY, 'UTC', undefined)).toEqual(points)
  expect(wholeBuckets(points, DAY, 'UTC', { from: at(0), to: after(2) })).toEqual([first, second])
  expect(wholeBuckets(points, DAY, 'UTC', { from: after(0), to: at(3) })).toEqual([second, third])
  expect(wholeBuckets([first], DAY, 'UTC', { from: after(0), to: at(3) })).toEqual([])
  expect(wholeBuckets([], DAY, 'UTC', undefined)).toEqual([])
})

describe('trendBlockedReason', () => {
  const reason = (granularity: Granularity, buckets?: number, runningTotal = false) =>
    trendBlockedReason({ granularity, runningTotal, buckets })

  it('says what a chart lacks', () => {
    expect(reason(DAY, 13)).toBe('Needs 14 whole days')
    expect(reason(WEEK, 3)).toBe('Needs 4 whole weeks')
    expect(reason(MONTH, 2)).toBe('Needs 3 whole months')
    expect(reason(HOUR, 100)).toBe('Only by day, week or month')
    expect(reason(MINUTE, 100)).toBe('Only by day, week or month')
    expect(reason(DAY, 30, true)).toBe('A running total always rises')
  })

  it('has none where a line can be drawn, or where nobody knows yet', () => {
    expect(reason(DAY, 14)).toBeNull()
    expect(reason(WEEK, 4)).toBeNull()
    expect(reason(MONTH, 3)).toBeNull()
    expect(reason(DAY)).toBeNull()
    expect(reason(UNSPECIFIED)).toBeNull()
  })

  it('names what a board needs before it has an answer', () => {
    expect([UNSPECIFIED, DAY, WEEK, HOUR].map(trendNeeds)).toEqual([
      'Needs 14 whole days',
      'Needs 14 whole days',
      'Needs 4 whole weeks',
      'Only by day, week or month',
    ])
  })
})

it('prints a growth with its sign, and a slow one never as 0', () => {
  expect(growthText(0.0234, DAY)).toBe('+2.3% a week')
  expect(growthText(-0.0234, WEEK)).toBe('−2.3% a week')
  expect(growthText(0.124, MONTH)).toBe('+12% a month')
  expect(growthText(0.000412, DAY)).toBe('+0.041% a week')
  expect(growthText(1.234, DAY)).toBe('+123% a week')
})

it('prints no growth above 999%, as one from next to nothing has no end', () => {
  const texts = [9.99, 9.991, 141, Number.POSITIVE_INFINITY].map(growth => growthText(growth, DAY))
  expect(texts).toEqual(['+999% a week', ...Array(3).fill('>999% a week')])
})
