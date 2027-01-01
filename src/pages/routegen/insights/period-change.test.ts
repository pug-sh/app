import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  type TrendSeries,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor } from '@/lib/event-colors'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import { parseFormula } from './formula'
import type { TrendsDraw } from './formula-series'
import { compareWithPrior } from './period-change'

const { AVG, MIN, SUM, TOTAL, UNIQUE_USERS } = AggregationType
const { PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
const { DAY, HOUR, MONTH, WEEK } = Granularity

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T10:00:00Z'))
})
afterEach(() => vi.useRealTimers())

const drawOf = (aggregation: AggregationType): TrendsDraw => ({
  kinds: ['purchase'],
  rows: [{ aggregation, hidden: false }],
  formulas: [],
  aggregationFor: () => aggregation,
})

const ratio = (): TrendsDraw => {
  const parsed = parseFormula('B / A', 2)
  if ('error' in parsed) throw new Error(parsed.error)
  return {
    kinds: ['visit', 'purchase'],
    rows: [TOTAL, TOTAL].map(aggregation => ({ aggregation, hidden: true })),
    formulas: [{ index: 0, label: 'Rate', node: parsed.node, expression: 'B / A', name: '' }],
    aggregationFor: () => TOTAL,
  }
}

// `total` is the server's own number for the whole of it, and `first` the start of its first bucket where that isn't
// the app's.
type Window = { from: string; to: string; rows: number[][]; total?: number; first?: string }

// Each row's values from the bucket on that the window starts in. The answer has no point for one without a value.
const seriesOf = ({ from, rows, total, first }: Window, granularity: Granularity, timeZone: string): TrendSeries[] =>
  rows.map((values, eventIndex) => {
    let time = first ? new Date(first) : floorToZoneBucket(new Date(from), granularity, timeZone)
    const points = values.flatMap(value => {
      const point = create(DataPointSchema, { time: timestampFromDate(time), value })
      time = nextZoneBucket(time, granularity, timeZone) ?? time
      return Number.isNaN(value) ? [] : [point]
    })
    return create(TrendSeriesSchema, { eventIndex, points, total })
  })

const comparisonOf = (
  now: Window,
  before: Window,
  { draw = drawOf(TOTAL), granularity = DAY, timeZone = 'UTC', analysis = {} } = {},
) => {
  const rangeOf = ({ from, to }: Window) => ({ from: new Date(from), to: new Date(to) })
  return compareWithPrior(
    { series: seriesOf(before, granularity, timeZone), label: 'vs prior', granularity, coveredRange: rangeOf(before) },
    {
      series: seriesOf(now, granularity, timeZone),
      coveredRange: rangeOf(now),
      granularity,
      timeZone,
      draw,
      bucketCount: now.rows[0].length,
      colors: [getIndexedColor(0)],
      analysis: { rolling: 0, runningTotal: false, ...analysis },
    },
  )
}

const changeOf = (...asked: Parameters<typeof comparisonOf>) => {
  const comparison = comparisonOf(...asked)
  expect(comparison?.label).toBe('vs prior')
  return comparison?.change
}

const NOW = '2026-12-28T10:00:00Z'
const days = (count: number, value: number) => Array.from({ length: count }, () => value)
// So that no two weeks are the same.
const wavy = (count: number, value: number) => Array.from({ length: count }, (_, i) => value + (i % 5) - (i % 3))

it("compares whole days alone: not today's, nor the one more that the earlier period has", () => {
  const now = { from: '2026-12-21T00:00:00Z', to: NOW, rows: [[...days(7, 100), 10]] }
  const before = { from: '2026-12-13T00:00:00Z', to: '2026-12-21T00:00:00Z', rows: [[900, ...days(7, 100)]] }
  expect(changeOf(now, before)).toEqual({ percent: 0 })
  expect(changeOf(now, { ...before, rows: [[900, ...days(7, 80)]] })).toEqual({ percent: 25 })
})

it('leaves out a first day that had begun before the range', () => {
  const now = { from: '2026-12-20T18:00:00Z', to: '2026-12-28T00:00:00Z', rows: [[25, ...days(7, 100)]] }
  const before = { from: '2026-12-13T12:00:00Z', to: now.from, rows: [[50, ...days(6, 100), 75]] }
  expect(changeOf(now, before)).toEqual({ percent: 0 })
})

it('says what a change is worth from two weeks on', () => {
  const from = { now: '2026-12-14T00:00:00Z', before: '2026-11-30T00:00:00Z' }
  const now = { from: from.now, to: NOW, rows: [[...wavy(14, 70), 3]] }
  const before = { from: from.before, to: from.now, rows: [wavy(14, 100)] }
  const change = changeOf(now, before)
  expect(change?.percent).toBeCloseTo(-29.7, 1)
  expect(change?.word).toBe('real')
  expect(changeOf(now, { ...before, rows: [[...days(7, 40), ...days(7, 110)]] })?.word).toBe('chance')

  const shorter = { ...now, from: '2026-12-15T00:00:00Z', rows: [[...wavy(13, 70), 3]] }
  expect(changeOf(shorter, { ...before, from: '2026-12-01T00:00:00Z', rows: [wavy(13, 100)] })).toEqual({
    percent: expect.closeTo(-30, 0),
  })
})

it('has no word for a change that prints as 0.0%', () => {
  const now = { from: '2026-12-14T00:00:00Z', to: '2026-12-28T00:00:00Z', rows: [wavy(14, 10_003)] }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [wavy(14, 10_000)] }
  expect(changeOf(now, before)).toEqual({ percent: 0 })
})

it('has no word for hours, weeks and months', () => {
  const steady = (from: string, to: string, count: number, value: number) => ({ from, to, rows: [wavy(count, value)] })
  expect(
    changeOf(
      steady('2026-12-26T10:00:00Z', NOW, 48, 70),
      steady('2026-12-24T10:00:00Z', '2026-12-26T10:00:00Z', 48, 100),
      { granularity: HOUR },
    ),
  ).toEqual({ percent: expect.closeTo(-30, 0) })
  expect(
    changeOf(
      steady('2026-08-31T00:00:00Z', '2026-12-21T00:00:00Z', 16, 70),
      steady('2026-05-11T00:00:00Z', '2026-08-31T00:00:00Z', 16, 100),
      { granularity: WEEK },
    ),
  ).toEqual({ percent: expect.closeTo(-30, 0) })
  expect(
    changeOf(
      steady('2026-01-01T00:00:00Z', '2026-12-01T00:00:00Z', 11, 70),
      steady('2025-02-01T00:00:00Z', '2026-01-01T00:00:00Z', 11, 100),
      { granularity: MONTH },
    ),
  ).toEqual({ percent: expect.closeTo(-30, 0) })
})

// Each period ends with a week that isn't whole: from Sunday, December 27, until now, and Sunday, November 29, alone.
it('compares whole weeks alone, also of a server that still starts them on Sunday', () => {
  const now = {
    from: '2026-11-30T00:00:00Z',
    first: '2026-11-29T00:00:00Z',
    to: NOW,
    rows: [[600, 700, 700, 700, 350]],
  }
  const before = {
    from: '2026-11-02T00:00:00Z',
    first: '2026-11-01T00:00:00Z',
    to: now.from,
    rows: [[600, 700, 700, 700, 100]],
  }
  expect(changeOf(now, before, { granularity: WEEK })).toEqual({ percent: 0 })
})

// Its answer leaves out a week without events. The range had one from December 6, so there are three whole ones.
it("counts an empty first week by that server's Sundays too", () => {
  const now = {
    from: '2026-12-02T00:00:00Z',
    first: '2026-12-06T00:00:00Z',
    to: NOW,
    rows: [[Number.NaN, 700, 700, 350]],
  }
  const before = {
    from: '2026-11-04T00:00:00Z',
    first: '2026-11-01T00:00:00Z',
    to: now.from,
    rows: [[400, 700, 700, 700, 300]],
  }
  expect(changeOf(now, before, { granularity: WEEK })).toEqual({ percent: expect.closeTo(-33.3, 1) })
})

it("goes by an average day's people, and by the sum of anything that adds up", () => {
  const now = { from: '2026-12-26T00:00:00Z', to: '2026-12-28T00:00:00Z', rows: [[30, 60]] }
  const before = { from: '2026-12-24T00:00:00Z', to: '2026-12-26T00:00:00Z', rows: [[40, 50]] }
  for (const aggregation of [TOTAL, SUM, UNIQUE_USERS]) {
    expect(changeOf(now, before, { draw: drawOf(aggregation) })).toEqual({ percent: 0 })
  }
  // An average of averages is no figure of the period's.
  expect(changeOf(now, { ...before, rows: [[4, 5]] }, { draw: drawOf(AVG) })).toBeUndefined()
})

it.each([PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV])("goes by the server's own numbers for %s", aggregation => {
  const now = { from: '2026-12-14T00:00:00Z', to: NOW, rows: [[...wavy(14, 70), 3]], total: 66 }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [wavy(14, 100)], total: 110 }
  const draw = drawOf(aggregation)
  expect(changeOf(now, before, { draw })).toEqual({ percent: -40, word: 'real' })
  // A server too old for it sends none, and its values are counts of events.
  expect(comparisonOf(now, { ...before, total: undefined }, { draw })).toBeUndefined()
})

it('has no value for a day without events where that is no 0', () => {
  const now = { from: '2026-12-14T00:00:00Z', to: '2026-12-28T00:00:00Z', rows: [[...wavy(13, 5), Number.NaN]] }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [[Number.NaN, ...wavy(13, 10)]] }
  expect(changeOf(now, before, { draw: drawOf(MIN) })).toEqual({ percent: expect.closeTo(-62.5), word: 'real' })
  // Nor is it one for all of them.
  expect(changeOf({ ...now, rows: [[Number.NaN]] }, before, { draw: drawOf(MIN) })).toBeUndefined()
})

it("goes by a formula's figure over the whole days, not by an average of its days", () => {
  const now = {
    from: '2026-12-26T00:00:00Z',
    to: NOW,
    rows: [
      [100, 300, 1],
      [50, 30, 1],
    ],
  }
  const before = {
    from: '2026-12-23T00:00:00Z',
    to: '2026-12-26T00:00:00Z',
    rows: [
      [9, 100, 100],
      [9, 20, 20],
    ],
  }
  // 80 of 400, as in the days before.
  expect(changeOf(now, before, { draw: ratio() })).toEqual({ percent: 0 })
})

it('is the same under a rolling average or a running total', () => {
  const now = { from: '2026-12-14T00:00:00Z', to: NOW, rows: [[...wavy(14, 70), 3]] }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [wavy(14, 100)] }
  const plain = changeOf(now, before)
  expect(changeOf(now, before, { analysis: { rolling: 7 } })).toEqual(plain)
  expect(changeOf(now, before, { analysis: { runningTotal: true } })).toEqual(plain)
})

it('has no change since nothing, and all of it down to nothing', () => {
  const now = { from: '2026-12-14T00:00:00Z', to: '2026-12-28T00:00:00Z', rows: [wavy(14, 70)] }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [days(14, 0)] }
  expect(changeOf(now, before)).toBeUndefined()
  // The answer has no point for a day without events.
  expect(changeOf({ ...now, rows: [[0]] }, { ...before, rows: [wavy(14, 70)] })).toEqual({
    percent: -100,
    word: 'real',
  })
})

it('counts whole days without events as 0, where events came only today', () => {
  const now = { from: '2026-12-14T00:00:00Z', to: NOW, rows: [[...days(14, Number.NaN), 5]] }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [wavy(14, 70)] }
  for (const aggregation of [TOTAL, SUM, UNIQUE_USERS]) {
    expect(changeOf(now, before, { draw: drawOf(aggregation) })).toEqual({ percent: -100, word: 'real' })
  }
  // The lowest of nothing is unknown.
  expect(changeOf(now, before, { draw: drawOf(MIN) })).toBeUndefined()
})

it("has no word for the server's own number of today alone, but for different values, of which a day can have 0", () => {
  const now = { from: '2026-12-14T00:00:00Z', to: NOW, rows: [[...days(14, Number.NaN), 5]], total: 5 }
  const before = { from: '2026-11-30T00:00:00Z', to: now.from, rows: [wavy(14, 70)], total: 50 }
  for (const aggregation of [PERCENTILE, TRIMMED_AVG, MODE, STDDEV]) {
    expect(changeOf(now, before, { draw: drawOf(aggregation) })).toEqual({ percent: -90 })
  }
  expect(changeOf(now, before, { draw: drawOf(DISTINCT) })).toEqual({ percent: -90, word: 'real' })
})

it('has none before a whole bucket has passed', () => {
  const today = { from: '2026-12-28T00:00:00Z', to: NOW, rows: [[10]] }
  expect(changeOf(today, { from: '2026-12-27T00:00:00Z', to: '2026-12-27T10:00:00Z', rows: [[20]] })).toBeUndefined()
})

it("counts days by the project's clock, also over the day it goes back", () => {
  const now = { from: '2026-10-25T04:00:00Z', to: '2026-11-08T05:00:00Z', rows: [wavy(14, 70)] }
  const before = { from: '2026-10-11T04:00:00Z', to: now.from, rows: [wavy(14, 100)] }
  expect(changeOf(now, before, { timeZone: 'America/New_York' })?.word).toBe('real')
})
