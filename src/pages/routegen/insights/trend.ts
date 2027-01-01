import { t } from '@lingui/core/macro'
import { cumsum, max, mean, sum } from 'd3-array'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { formatGrowth } from '@/lib/intl'
import { isWholeBucket } from './analysis'
import type { ChartPoint } from './charts/types'

export type Trend = {
  // The line's two ends: the first and the last whole bucket with a value.
  from: Date
  to: Date
  start: number
  end: number
  // Whether the line says anything, or the ups and downs around it hide where it goes.
  clear: boolean
  // In a week, or in a month where the buckets are months. None where the line touches 0, which nothing grows from.
  growth?: number
}

// One for each series, or none where it has too few values.
export type Trends = readonly (Trend | undefined)[]

// The most series whose lines can still be told apart. With more there are only the figures.
export const MAX_TREND_LINES = 5

// A shared dashboard hands down an unset one until somebody picks, and the server draws days for it.
const asDrawn = (granularity: Granularity) => granularity || Granularity.DAY

// Fewer whole buckets than this say nothing of a direction. Two weeks have each weekday twice. The hints name these.
const LEAST: Partial<Record<Granularity, number>> = {
  [Granularity.DAY]: 14,
  [Granularity.WEEK]: 4,
  [Granularity.MONTH]: 3,
}

export const trendNeeds = (granularity: Granularity) => {
  if (!LEAST[asDrawn(granularity)]) return t`Only by day, week or month`
  if (granularity === Granularity.WEEK) return t`Needs 4 whole weeks`
  if (granularity === Granularity.MONTH) return t`Needs 3 whole months`
  return t`Needs 14 whole days`
}

// `buckets` is how many whole ones the chart has, left out where there is no answer to count them in.
export const trendBlockedReason = ({
  granularity,
  runningTotal,
  buckets,
}: {
  granularity: Granularity
  runningTotal: boolean
  buckets?: number
}) => {
  if (runningTotal) return t`A running total always rises`
  const least = LEAST[asDrawn(granularity)]
  const enough = least !== undefined && (buckets === undefined || buckets >= least)
  return enough ? null : trendNeeds(granularity)
}

export const growthText = (growth: number, granularity: Granularity) => {
  const change = formatGrowth(growth)
  return granularity === Granularity.MONTH ? t`${change} a month` : t`${change} a week`
}

/** What a figure says of its trend line: how fast it goes, or that there is no telling. */
export const growthFigure = (trend: Trend | undefined, granularity: Granularity) => {
  if (trend && !trend.clear) return { value: t`no clear trend` }
  if (trend?.growth === undefined) return undefined
  return { label: t`trend`, value: growthText(trend.growth, granularity) }
}

// Only the two ends of a chart can be cut short.
export const wholeBuckets = (
  points: readonly ChartPoint[],
  granularity: Granularity,
  timeZone: string,
  range: TimeRange | undefined,
) =>
  points.filter(
    ({ date }, i) => (i > 0 && i < points.length - 1) || isWholeBucket(date, asDrawn(granularity), timeZone, range),
  )

const squares = (values: readonly number[]) => sum(values, value => value * value)

// The line of best fit through `values`, each at its place in `places`, with every weekday against its own level where
// `season` is 7.
//
// It is clear when both hold:
// - Chance would draw a slope like it less than once in 20 times. Neighbouring days that are alike count for fewer.
// - One step from a level to another, as a sale or a new page makes, doesn't tell the days much better than the line.
// A day far off the others counts only as far as three times their usual distance, so one odd day hardly moves it.
const fitLine = (places: readonly number[], values: readonly number[], season: number) => {
  const weekdays = places.map(place => place % season)
  const apart = (list: readonly number[]) => {
    const levels = Array.from({ length: season }, (_, weekday) =>
      mean(list, (each, i) => (weekdays[i] === weekday ? each : undefined)),
    )
    return list.map((each, i) => each - (levels[weekdays[i]] ?? 0))
  }
  const xs = apart(places)
  const across = squares(xs)
  const fit = (counted: readonly number[]) => {
    const ys = apart(counted)
    const slope = sum(xs, (x, i) => x * ys[i]) / across
    return { counted, slope, rest: ys.map((y, i) => y - slope * xs[i]) }
  }

  let line = fit(values)
  let far = Number.POSITIVE_INFINITY
  // Where most days are 0 the usual distance is next to nothing, and every day that isn't 0 would count as odd.
  const rare = values.filter(value => value === 0).length > values.length / 2
  for (let round = 0; round < 10 && !rare; round++) {
    const { counted, rest } = line
    const drawn = counted.map((value, i) => value - rest[i])
    const off = values.map((value, i) => value - drawn[i])
    far = 3 * (mean(off, each => Math.min(Math.abs(each), far)) ?? 0)
    line = fit(off.map((each, i) => drawn[i] + Math.max(-far, Math.min(far, each))))
  }

  const { counted, slope, rest } = line
  const count = values.length
  const middle = mean(places) ?? 0
  const height = mean(counted) ?? 0

  const left = squares(rest)
  const alike = left > 0 ? Math.min(0.95, Math.max(0, sum(rest.slice(1), (each, i) => each * rest[i]) / left)) : 0
  // What the line and the weekdays leave to judge it by: two of four weeks, one of three months.
  const own = count - new Set(weekdays).size - 1
  const free = Math.max(Math.min(own, 3), (own * (1 - alike)) / (1 + alike))
  // 1 in 20, by chi-squared with one degree. It lets chance through too often where fewer than three are left.
  const limit = own < 3 ? 4.66 : 3.84
  const byChance = free * Math.log1p((slope ** 2 * across) / left) <= limit

  // The days without their weekdays, and what the best single step leaves of their distances.
  const level = rest.map((each, i) => each + slope * (places[i] - middle))
  const before = cumsum(level)
  const step = max(level.slice(1), (_, i) => (before[i] ** 2 * count) / ((i + 1) * (count - i - 1))) ?? 0
  const byStep = squares(level) - step <= 0.75 * left

  return { at: (place: number) => height + slope * (place - middle), clear: !byChance && !byStep }
}

/**
 * Where the values of whole buckets in a row go, NaN for one without. It takes `least` of them, and those `season` apart
 * are alike, as days a week apart. What the line grows by is per season.
 */
export const trendThrough = (
  buckets: readonly { date: Date; value: number }[],
  least: number,
  season: number,
): Trend | undefined => {
  const places = [...buckets.keys()].filter(i => !Number.isNaN(buckets[i].value))
  if (places.length < least) return undefined
  const { at, clear } = fitLine(
    places,
    places.map(i => buckets[i].value),
    season,
  )
  const [first, last] = [places[0], places[places.length - 1]]
  const [start, end] = [at(first), at(last)]
  const growth = start > 0 && end > 0 ? (end / start) ** (season / (last - first)) - 1 : undefined
  return { from: buckets[first].date, to: buckets[last].date, start, end, clear, growth }
}

export const seriesTrends = (
  points: readonly ChartPoint[],
  granularity: Granularity,
  timeZone: string,
  range: TimeRange | undefined,
): Trends => {
  const whole = wholeBuckets(points, granularity, timeZone, range)
  const least = LEAST[asDrawn(granularity)] ?? Number.POSITIVE_INFINITY
  const season = asDrawn(granularity) === Granularity.DAY ? 7 : 1
  return (points[0]?.values ?? []).map((_, si) =>
    trendThrough(
      whole.map(({ date, values }) => ({ date, value: values[si] })),
      least,
      season,
    ),
  )
}
