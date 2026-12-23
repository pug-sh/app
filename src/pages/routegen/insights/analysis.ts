import { cumsum, mean, sum } from 'd3-array'
import {
  type GoalLine,
  type VisualizationOptions,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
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
  goals: readonly GoalLine[]
}

// What each view takes besides an average or a running total. A pie takes none of it, nor those.
export const VIEW_ANALYSIS: Record<ViewMode, { percentStack?: true; goals?: true }> = {
  line: { goals: true },
  area: { goals: true },
  'bar-grouped': { goals: true },
  'bar-stacked': { percentStack: true, goals: true },
  table: {},
  pie: {},
}

const DAYS = { unit: 'day', windows: [7, 14, 28] }

const ROLLING: Record<Granularity, { unit: string; windows: number[] }> = {
  [Granularity.UNSPECIFIED]: DAYS,
  [Granularity.MINUTE]: { unit: 'minute', windows: [] },
  [Granularity.HOUR]: { unit: 'hour', windows: [24] },
  [Granularity.DAY]: DAYS,
  [Granularity.WEEK]: { unit: 'week', windows: [4] },
  [Granularity.MONTH]: { unit: 'month', windows: [3] },
}

// The windows to pick from, with the one already picked: a tile keeps its 7 buckets when its dashboard goes weekly.
export const rollingWindows = (granularity: Granularity, picked: number | undefined) => {
  const windows = [...ROLLING[granularity].windows]
  if (picked && !windows.includes(picked)) windows.push(picked)
  return windows.sort((a, b) => a - b)
}

export const rollingLabel = (window: number, granularity: Granularity) =>
  `${window}-${ROLLING[granularity].unit} average`

// What each point of the chart holds, when that isn't its bucket's own value.
export const analysisLabel = ({ rolling, runningTotal }: Analysis, granularity: Granularity) => {
  if (runningTotal) return 'Running total'
  return rolling ? rollingLabel(rolling, granularity) : undefined
}

export const runningTotalBlockedReason = (spec: InsightQuerySpec | undefined) => {
  const aggregations = specAggregations(spec)
  if (aggregations.includes(AggregationType.UNIQUE_USERS)) return 'Would count returning users again'
  if (aggregations.some(aggregation => SERIES_COLLAPSE[aggregation] !== 'sum')) return 'Needs totals or sums'
  return null
}

// A stored running total outlives a switch to unique users, so it stands only where the rows add up.
export const tileAnalysis = (viz: VisualizationOptions | undefined, spec: InsightQuerySpec | undefined): Analysis => ({
  rolling: viz?.rollingWindow || undefined,
  runningTotal: viz?.runningTotal === true && !runningTotalBlockedReason(spec),
  percentStack: viz?.percentStack === true,
  goals: viz?.goalLines ?? [],
})

// A bucket with no value is left out of the average rather than read as 0.
export const rollingAverage = (values: readonly number[], window: number) =>
  values.map((_, t) => mean(values.slice(Math.max(0, t - window + 1), t + 1)) ?? Number.NaN)

const runningTotals = (values: readonly number[]) => [...cumsum(values)]

const BUCKET_ENDED_MS = 1000 // a range ends a millisecond short of its last bucket

// Whether the last bucket has more to come, or the range stops partway through it.
const endsPartway = (last: Date, granularity: Granularity, timeZone: string, range: TimeRange | undefined) => {
  const end = nextZoneBucket(last, granularity, timeZone)
  if (!end) return false
  return end.getTime() - Math.min(range?.to.getTime() ?? Number.POSITIVE_INFINITY, Date.now()) > BUCKET_ENDED_MS
}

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

// Each value over its bucket's whole, or no value where the bucket holds nothing.
export const bucketShares = (points: readonly ChartPoint[]): ChartPoint[] =>
  points.map(point => {
    const whole = sum(point.values, Math.abs)
    return { ...point, values: point.values.map(value => value / whole) }
  })

const F = VisualizationOptions_YAxisFormat

const GOAL_UNITS: Partial<Record<VisualizationOptions_YAxisFormat, string>> = {
  [F.PERCENT]: '%',
  [F.PERCENT_OF_HUNDRED]: '%',
  [F.DURATION_MS]: 'ms',
  [F.DURATION_SECONDS]: 'sec',
  [F.DURATION_MINUTES]: 'min',
  [F.DURATION_HOURS]: 'hours',
  [F.SIZE_BYTES]: 'bytes',
  ...CURRENCIES,
}

export const goalUnit = (format: ValueFormat | undefined) => format && GOAL_UNITS[format.kind]

const goalScale = (format: ValueFormat | undefined) => (format?.kind === F.PERCENT ? 100 : 1)

// A goal is stored as its series' values are, and a percent is typed as it reads: 25 for 0.25. Twelve digits, or 0.07
// would come back as 7.000000000000001.
export const typedGoal = (value: number, format: ValueFormat | undefined) =>
  Number((value * goalScale(format)).toPrecision(12))

// A comma groups thousands, as the axis prints them, or else marks the decimals.
const GROUPED = /^[+-]?[1-9]\d{0,2}(,\d{3})+(?![\d,])/

export const parseGoal = (typed: string, format: ValueFormat | undefined) => {
  const text = typed.replace(/\s/g, '')
  return Number.parseFloat(GROUPED.test(text) ? text.replaceAll(',', '') : text.replace(',', '.')) / goalScale(format)
}
