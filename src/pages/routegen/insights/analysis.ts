import { plural, t } from '@lingui/core/macro'
import { cumsum, mean, sum } from 'd3-array'
import {
  type GoalLine,
  type VisualizationOptions,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { formatCount, numberFormat } from '@/lib/intl'
import { nextZoneBucket } from '@/lib/timezone'
import type { ChartPoint } from './charts/types'
import type { ViewMode } from './constants'
import { SERIES_COLLAPSE, specAggregations } from './helpers'
import { CURRENCIES, type ValueFormat } from './value-format'

export type Goal = Pick<GoalLine, 'value' | 'label'>

// What a trends chart does with an answer it already has. `rolling` is a window in buckets.
export type Analysis = {
  rolling?: number
  runningTotal: boolean
  percentStack: boolean
  trendLine: boolean
  goals: readonly GoalLine[]
}

// What each view takes besides an average or a running total. Those that show the whole range's numbers, and the hours of
// a week, take none of it, nor those.
export const VIEW_ANALYSIS: Record<ViewMode, { percentStack?: true; trendLine?: true; goals?: true }> = {
  line: { trendLine: true, goals: true },
  area: { trendLine: true, goals: true },
  'bar-grouped': { trendLine: true, goals: true },
  'bar-stacked': { percentStack: true, goals: true },
  table: {},
  pie: {},
  treemap: {},
  sunburst: {},
  'weekday-hour': {},
}

const DAYS = [7, 14, 28]

const ROLLING: Record<Granularity, number[]> = {
  [Granularity.UNSPECIFIED]: DAYS,
  [Granularity.MINUTE]: [],
  [Granularity.HOUR]: [24],
  [Granularity.DAY]: DAYS,
  [Granularity.WEEK]: [4],
  [Granularity.MONTH]: [3],
}

// The windows to pick from, with the one already picked: a tile keeps its 7 buckets when its dashboard goes weekly.
export const rollingWindows = (granularity: Granularity, picked: number | undefined) => {
  const windows = [...ROLLING[granularity]]
  if (picked && !windows.includes(picked)) windows.push(picked)
  return windows.sort((a, b) => a - b)
}

export const rollingLabel = (window: number, granularity: Granularity) => {
  if (granularity === Granularity.MINUTE) return plural(window, { other: '#-minute average' })
  if (granularity === Granularity.HOUR) return plural(window, { other: '#-hour average' })
  if (granularity === Granularity.WEEK) return plural(window, { other: '#-week average' })
  if (granularity === Granularity.MONTH) return plural(window, { other: '#-month average' })
  return plural(window, { other: '#-day average' })
}

// What each point of the chart holds, when that isn't its bucket's own value.
export const analysisLabel = ({ rolling, runningTotal }: Analysis, granularity: Granularity) => {
  if (runningTotal) return t`Running total`
  return rolling ? rollingLabel(rolling, granularity) : undefined
}

export const runningTotalBlockedReason = (spec: InsightQuerySpec | undefined) => {
  const aggregations = specAggregations(spec)
  if (aggregations.includes(AggregationType.UNIQUE_USERS)) return t`Would count returning users again`
  if (aggregations.some(aggregation => SERIES_COLLAPSE[aggregation] !== 'sum')) return t`Needs totals or sums`
  return null
}

// A stored running total outlives a switch to unique users, so it stands only where the rows add up. A stored trend line
// outlives a running total, which always rises. The rates of a funnel over time take neither a total nor an average.
export const tileAnalysis = (viz: VisualizationOptions | undefined, spec: InsightQuerySpec | undefined): Analysis => {
  const runningTotal = viz?.runningTotal === true && !spec?.includePoints && !runningTotalBlockedReason(spec)
  return {
    rolling: spec?.includePoints ? undefined : viz?.rollingWindow || undefined,
    runningTotal,
    percentStack: viz?.percentStack === true,
    trendLine: viz?.trendLine === true && !runningTotal,
    goals: viz?.goalLines ?? [],
  }
}

// A bucket with no value is left out of the average rather than read as 0.
export const rollingAverage = (values: readonly number[], window: number) =>
  values.map((_, t) => mean(values.slice(Math.max(0, t - window + 1), t + 1)) ?? Number.NaN)

const runningTotals = (values: readonly number[]) => [...cumsum(values)]

export const BUCKET_ENDED_MS = 1000 // a range ends a millisecond short of its last bucket

// Whether a bucket has more to come, or the range stops partway through it.
export const endsPartway = (start: Date, granularity: Granularity, timeZone: string, range: TimeRange | undefined) => {
  const end = nextZoneBucket(start, granularity, timeZone)
  if (!end) return false
  return end.getTime() - Math.min(range?.to.getTime() ?? Number.POSITIVE_INFINITY, Date.now()) > BUCKET_ENDED_MS
}

// Whether a bucket is over and all of it is in the range, which can also begin partway through its first.
export const isWholeBucket = (start: Date, granularity: Granularity, timeZone: string, range: TimeRange | undefined) =>
  !(range && start < range.from) && !endsPartway(start, granularity, timeZone, range)

// What a chart does to each row before its formulas run, or undefined when it draws them as they are.
export const rowTransform = (
  analysis: Pick<Analysis, 'rolling' | 'runningTotal'> | undefined,
  dates: readonly Date[],
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
  drawn = dates.length,
) => {
  if (analysis?.runningTotal) return runningTotals
  const window = analysis?.rolling
  if (!window) return undefined
  // An average would dip for a day that has only begun, so that one has none. A line needs two points left to draw.
  const cut = drawn > 2 && endsPartway(dates[dates.length - 1], granularity, timeZone, range)
  return (values: readonly number[]) => {
    const averages = rollingAverage(values, window)
    if (cut) averages[averages.length - 1] = Number.NaN
    return averages
  }
}

export const SHARE_FORMAT: ValueFormat = { kind: VisualizationOptions_YAxisFormat.PERCENT }
/** Of a funnel over time. */
export const RATE_FORMAT: ValueFormat = { ...SHARE_FORMAT, isRate: true }

// Each value over its bucket's whole, or no value where the bucket holds nothing.
export const bucketShares = (points: readonly ChartPoint[]): ChartPoint[] =>
  points.map(point => {
    const whole = sum(point.values, Math.abs)
    return { ...point, values: point.values.map(value => value / whole) }
  })

const F = VisualizationOptions_YAxisFormat

const goalUnits = (): Partial<Record<VisualizationOptions_YAxisFormat, string>> => ({
  [F.PERCENT]: '%',
  [F.PERCENT_OF_HUNDRED]: '%',
  [F.DURATION_MS]: t`ms`,
  [F.DURATION_SECONDS]: t`sec`,
  [F.DURATION_MINUTES]: t({ message: 'min', context: 'minutes' }),
  [F.DURATION_HOURS]: t`hours`,
  [F.SIZE_BYTES]: t`bytes`,
  ...CURRENCIES,
})

export const goalUnit = (format: ValueFormat | undefined) => format && goalUnits()[format.kind]

const goalScale = (format: ValueFormat | undefined) => (format?.kind === F.PERCENT ? 100 : 1)

// A goal is stored as its series' values are, and a percent is typed as it reads: 25 for 0.25. Twelve digits, or 0.07
// would come back as 7.000000000000001.
export const typedGoal = (value: number, format: ValueFormat | undefined) =>
  numberFormat({ maximumSignificantDigits: 12, useGrouping: false }).format(value * goalScale(format))

// A comma or a dot groups thousands where the language's own numbers do, as the axis prints them, or else marks the
// decimals. The first of several always groups. Spanish leaves four digits whole, so the number asked about has five.
const GROUPED = /^[+-]?[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?!\d|\1)/
const ungrouped = (text: string) => {
  const mark = text.match(GROUPED)?.[1]
  if (!mark) return text
  return text.split(/[.,]/).length > 2 || formatCount(10_000).includes(mark) ? text.replaceAll(mark, '') : text
}

export const parseGoal = (typed: string, format: ValueFormat | undefined) => {
  // NFKC turns a Chinese input method's wide １，５００ into 1,500.
  const text = typed.normalize('NFKC').replace(/\s/g, '')
  return Number.parseFloat(ungrouped(text).replace(',', '.')) / goalScale(format)
}
