import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  VisualizationOptions_YAxisFormat as Format,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { speak } from '@/test/speak'
import {
  bucketShares,
  goalUnit,
  parseGoal,
  rollingAverage,
  rollingWindows,
  rowTransform,
  runningTotalBlockedReason,
  tileAnalysis,
  typedGoal,
} from './analysis'

const { TOTAL, SUM, UNIQUE_USERS, AVG } = AggregationType
const counting = (...aggregations: AggregationType[]) =>
  create(InsightQuerySpecSchema, { events: aggregations.map(aggregation => ({ aggregation })) })
const day = (n: number) => new Date(Date.UTC(2026, 11, n))

afterEach(() => vi.useRealTimers())

describe('rollingAverage', () => {
  it('averages each bucket with those before it, and the first with what they have', () => {
    expect(rollingAverage([2, 4, 6, 8], 2)).toEqual([2, 3, 5, 7])
  })

  it('leaves out a bucket with no value rather than reading it as 0', () => {
    expect(rollingAverage([Number.NaN, 4, Number.NaN, 8], 2)).toEqual([Number.NaN, 4, 4, 8])
  })
})

describe('rowTransform', () => {
  const averages = (days: number[], rangeEnd?: Date) =>
    rowTransform(
      { rolling: 2, runningTotal: false },
      days.map(day),
      Granularity.DAY,
      'UTC',
      rangeEnd && {
        from: day(1),
        to: rangeEnd,
      },
    )?.(days.map(() => 10))

  it('has no average for a day still filling, or one the range stops partway through', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 9) })
    expect(averages([1, 2, 3])).toEqual([10, 10, Number.NaN])

    vi.setSystemTime(day(20))
    expect(averages([1, 2, 3])).toEqual([10, 10, 10])
    expect(averages([1, 2, 3], new Date(Date.UTC(2026, 11, 3, 9)))).toEqual([10, 10, Number.NaN])
    // A picked range ends on its last millisecond.
    expect(averages([1, 2, 3], new Date(day(4).getTime() - 1))).toEqual([10, 10, 10])
  })

  it('keeps the two points a line needs', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 2, 9) })
    expect(averages([1, 2])).toEqual([10, 10])
  })
})

it('offers the windows of a granularity, and one picked on another', () => {
  expect(rollingWindows(Granularity.DAY, undefined)).toEqual([7, 14, 28])
  expect(rollingWindows(Granularity.WEEK, 7)).toEqual([4, 7])
  expect(rollingWindows(Granularity.MINUTE, undefined)).toEqual([])
})

it.each([
  ['totals and sums', counting(TOTAL, SUM), null],
  ['unique users', counting(TOTAL, UNIQUE_USERS), 'Would count returning users again'],
  ['an average', counting(AVG), 'Needs totals or sums'],
  ['sessions', create(InsightQuerySpecSchema, { session: { metric: SessionMetric.SESSIONS } }), null],
  [
    'a bounce rate',
    create(InsightQuerySpecSchema, { session: { metric: SessionMetric.BOUNCE_RATE } }),
    'Needs totals or sums',
  ],
])('says whether %s can run up a total', (_, spec, reason) => {
  expect(runningTotalBlockedReason(spec)).toBe(reason)
  const viz = create(VisualizationOptionsSchema, { runningTotal: true })
  expect(tileAnalysis(viz, spec)?.runningTotal).toBe(reason === null)
})

it('has no trend line of a running total, which always rises', () => {
  const trendLine = (viz: MessageInitShape<typeof VisualizationOptionsSchema>, spec = counting(TOTAL)) =>
    tileAnalysis(create(VisualizationOptionsSchema, viz), spec).trendLine
  expect(trendLine({})).toBe(false)
  expect(trendLine({ trendLine: true, rollingWindow: 7 })).toBe(true)
  expect(trendLine({ trendLine: true, runningTotal: true })).toBe(false)
  // Unique users have no running total, so a stored one doesn't stand in the way.
  expect(trendLine({ trendLine: true, runningTotal: true }, counting(UNIQUE_USERS))).toBe(true)
})

it('neither adds up nor averages the rates of a funnel over time', () => {
  const viz = create(VisualizationOptionsSchema, { trendLine: true, runningTotal: true, rollingWindow: 7 })
  const spec = create(InsightQuerySpecSchema, { includePoints: true, events: [{}, {}] })
  const { rolling, runningTotal, trendLine } = tileAnalysis(viz, spec)
  expect({ rolling, runningTotal, trendLine }).toEqual({ rolling: undefined, runningTotal: false, trendLine: true })
})

it('shares a bucket out by size, and has no share of an empty one', () => {
  const shares = bucketShares([
    { date: day(1), values: [3, -1, Number.NaN] },
    { date: day(2), values: [0, 0, 0] },
  ])
  expect(shares.map(point => point.values)).toEqual([
    [0.75, -0.25, Number.NaN],
    [Number.NaN, Number.NaN, Number.NaN],
  ])
})

it.each([
  ['a Percent (0 to 1)', Format.PERCENT, 0.07, '7'],
  ['a Percent (0 to 100)', Format.PERCENT_OF_HUNDRED, 7, '7'],
  ['a plain', Format.NUMBER, 1200.5, '1200.5'],
])('types %s goal as its axis prints it', (_, kind, stored, typed) => {
  expect(typedGoal(stored, { kind })).toBe(typed)
  expect(parseGoal(typed, { kind })).toBeCloseTo(stored, 12)
})

it.each([
  ['1,500', 1500],
  ['-1,234,567.5', -1234567.5],
  ['+1,500', 1500],
  ['12,5', 12.5],
  ['0,125', 0.125],
  ['1 500,25', 1500.25],
  ['１，５００．５', 1500.5],
  ['1.500', 1.5],
  ['1.500,25', 1500.25],
])('reads a goal typed as %s', (typed, value) => {
  expect(parseGoal(typed, undefined)).toBe(value)
})

// Its axis groups thousands with a no-break space, so one comma always marks the decimals.
it.each([
  ['1,500', 1.5],
  ['1,500,000', 1_500_000],
  ['1 500,25', 1500.25],
  ['1\u00a0500,25', 1500.25],
  ['12.5', 12.5],
])('reads a goal typed as %s in Russian', (typed, value) => {
  speak('ru')
  expect(parseGoal(typed, undefined)).toBe(value)
})

// Their axes group thousands with a dot, the Spanish one from 10.000 on.
describe.each([
  ['Portuguese', 'pt'],
  ['Spanish', 'es'],
] as const)('in %s', (_, language) => {
  it.each([
    ['1.500', 1500],
    ['15.000', 15_000],
    ['1.500.000', 1_500_000],
    ['1.500,25', 1500.25],
    ['1,5', 1.5],
    ['1,500', 1.5],
    ['12.5', 12.5],
    ['0.125', 0.125],
  ])('reads a goal typed as %s', (typed, value) => {
    speak(language)
    expect(parseGoal(typed, undefined)).toBe(value)
  })
})

// Shown as 1.125, it would be read back as 1125 once someone edited it.
it('shows a goal with the decimal mark of the language', () => {
  speak('pt')
  expect(typedGoal(1.125, undefined)).toBe('1,125')
  expect(typedGoal(1500, undefined)).toBe('1500')
})

const ends = (granularity: Granularity, now: string, dates: string[], timeZone = 'UTC', to?: string) => {
  vi.useFakeTimers({ now: new Date(now) })
  const range = to ? { from: new Date(dates[0]), to: new Date(to) } : undefined
  const starts = dates.map(date => new Date(date))
  return rowTransform(
    { rolling: 2, runningTotal: false },
    starts,
    granularity,
    timeZone,
    range,
  )?.(dates.map(() => 10)).at(-1)
}

it('ends an hour an hour on, a week a week on, and a day at midnight in its zone', () => {
  const hours = ['2026-12-03T07:00Z', '2026-12-03T08:00Z', '2026-12-03T09:00Z']
  expect(ends(Granularity.HOUR, '2026-12-03T09:30Z', hours)).toBeNaN()
  expect(ends(Granularity.HOUR, '2026-12-03T10:00Z', hours)).toBe(10)
  expect(ends(Granularity.WEEK, '2026-12-03T09:00Z', ['2026-11-16', '2026-11-23', '2026-11-30'])).toBeNaN()
  // Midnight in Kolkata is 18:30 the day before in UTC.
  const days = ['2026-11-30T18:30Z', '2026-12-01T18:30Z', '2026-12-02T18:30Z']
  expect(ends(Granularity.DAY, '2026-12-03T09:00Z', days, 'Asia/Kolkata')).toBeNaN()
})

it('a running total keeps the day still filling', () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 9) })
  expect(rowTransform({ runningTotal: true }, [1, 2, 3].map(day), Granularity.DAY, 'UTC')?.([1, 2, 3])).toEqual([
    1, 3, 6,
  ])
})

it('a range that runs to the end of today still has a day filling', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03']
  expect(ends(Granularity.DAY, '2026-12-03T09:00Z', days, 'UTC', '2026-12-03T23:59:59.999Z')).toBeNaN()
})

it('a total beside an average has no running total', () => {
  expect(runningTotalBlockedReason(counting(TOTAL, AVG))).toBe('Needs totals or sums')
})

it.each([
  [Format.DURATION_MS, 'ms'],
  [Format.DURATION_SECONDS, 'sec'],
  [Format.DURATION_MINUTES, 'min'],
  [Format.DURATION_HOURS, 'hours'],
])('names the unit of a goal, %i', (kind, unit) => {
  expect(goalUnit({ kind })).toBe(unit)
})
