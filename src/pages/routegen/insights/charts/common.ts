import { t } from '@lingui/core/macro'
import { extent } from 'd3-array'
import { scaleLinear } from 'd3-scale'
import { curveMonotoneX } from 'd3-shape'
import { useAtomValue } from 'jotai'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DEFAULT_Y_DOMAIN_TWEEN_MS } from '@/components/charts/chart-phase'
import type { LineProps } from '@/components/charts/line'
import {
  niceYDomain,
  resolveComposedBarValueDomain,
  resolveTimeSeriesYDomain,
  type YDomain,
} from '@/components/charts/y-domain-utils'
import { themeFontsAtom } from '@/data/theme.atoms'
import { fadedColor, type SeriesColor } from '@/lib/event-colors'
import { nextZoneBucket } from '@/lib/timezone'
import { TODAYS_LINE } from '@/theme/style'
import type { Goal } from '../analysis'
import type { PeriodChange } from '../period-change'
import { type Counted, type OpenEnd, openEnd } from '../still-counting'
import type { Trends } from '../trend'
import { formatAxisValue, formatValue, type Room, type ValueFormat } from '../value-format'
import {
  formatAxisDate,
  formatTooltipDate,
  formatTooltipTitle,
  formatWithinBucket,
  rootScale,
  spansMultipleDays,
  yAxisLabelWidth,
} from './helpers'
import { openBucketText } from './still-counting-text'
import type { ChartPoint } from './types'

// Line defaults to curveNatural, which overshoots, and the y-domain pins the floor at 0 and (with the
// build patch) the top just above the peak, so the overshoot crosses both. Monotone can't overshoot.
export const SERIES_CURVE = curveMonotoneX

// Top: 8px is the floor, room for the top tick label's upper half, unless notes' markers take more. Right: just clears
// the hover dot's 13px halo; the end date label and the pill are kept inside. Left is sized to the y labels by
// useChartMargin.
export const CHART_MARGIN = { top: 8, right: 13 }
// From the y labels to the plot, matching the band right of it: CHART_MARGIN.right plus a tile's 17px of padding and
// border.
export const Y_LABEL_GAP = CHART_MARGIN.right + 17
// The vendored charts' own, which holds the date labels and the pill.
const AXIS_HEIGHT = 40
// Under the notes' rail, only what the pill needs at its tallest: 32 px, and the 4 px it keeps below it.
const RAIL_AXIS_HEIGHT = 36
// Between the pill for the notes that cover all of the plot and what is under it.
const PILL_GAP = 4

// Labels and grid rows; vite.config.ts rounds the vendored y-domain at the same count, so the top is a label wherever
// y-axis.tsx has room for them all.
export const Y_TICK_COUNT = 6

// A bucket's shares can add up to a hair over 1, which would round the axis up to 120%.
export const shareDomain = ([low]: YDomain): YDomain => [low < 0 ? -1 : 0, 1]

// A fixed y label column indents a short axis ("8") and clips a long one ("100,000"), so this reruns the shell's
// target domain and the axis's ticks to fit the widest label.
export const useChartMargin = (
  rows: Record<string, unknown>[],
  seriesCount: number,
  formatTick: (value: number) => string,
  {
    compare = false,
    band = false,
    goals = false,
    bars = false,
    stacked = false,
    shares = false,
    row = 0,
    rail = 0,
    pill = 0,
    atOnce = false,
  } = {},
) => {
  const { text: font } = useAtomValue(themeFontsAtom)
  const left = useMemo(() => {
    const keys = Array.from({ length: seriesCount }, (_, si) => `series${si}`)
    if (compare) keys.push(COMPARE_KEY)
    if (band) keys.push(BAND_LOW_KEY, BAND_HIGH_KEY)
    const goalKeys = goals ? [GOAL_LOW_KEY, GOAL_HIGH_KEY] : []
    const auto = bars
      ? resolveComposedBarValueDomain(rows, keys, goalKeys, stacked)
      : resolveTimeSeriesYDomain(rows, [...keys, ...goalKeys], undefined)
    const ticks = scaleLinear()
      .domain(niceYDomain(shares ? shareDomain(auto) : auto))
      .ticks(Y_TICK_COUNT)
    const widest = Math.max(0, ...ticks.map(tick => yAxisLabelWidth(formatTick(tick), font)))
    return Math.ceil(widest * rootScale()) + Y_LABEL_GAP
  }, [rows, seriesCount, formatTick, compare, band, goals, bars, stacked, shares, font])

  // The axis fades its old labels out as a new domain lands, so a column that narrows at once would clip them.
  const [held, setHeld] = useState(left)
  useEffect(() => {
    if (atOnce) return
    if (left >= held) {
      setHeld(left)
      return
    }
    const id = setTimeout(() => setHeld(left), DEFAULT_Y_DOMAIN_TWEEN_MS)
    return () => clearTimeout(id)
  }, [atOnce, left, held])

  return {
    ...CHART_MARGIN,
    top: (pill > 0 ? pill + PILL_GAP : 0) + Math.max(row, CHART_MARGIN.top),
    left: atOnce ? left : Math.max(left, held),
    bottom: rail > 0 ? RAIL_AXIS_HEIGHT + rail : AXIS_HEIGHT,
  }
}

// Prefixed so they can't collide with a `series${i}` index.
export const COMPARE_KEY = '__compare'
export const BAND_LOW_KEY = '__bandLow'
export const BAND_HIGH_KEY = '__bandHigh'
// Only where the low and the high are one number.
export const BAND_FLAT_KEY = '__bandFlat'
// The lowest and the highest of the goals and the trends' upper ends, on every row, for the y range to take them in.
export const GOAL_LOW_KEY = '__goalLow'
export const GOAL_HIGH_KEY = '__goalHigh'
const PENDING_KEY = '__pending'

// The compare-vs-prior window. `values` is already laid over this window's buckets by the caller
// (alignComparisonValues), one per row of `data`.
export type ChartComparison = { label: string; values: number[]; color: SeriesColor; change?: PeriodChange }

export type BandRange = { low: number; high: number }

// What is usual for each bucket: one entry per row of `data`, undefined where a bucket has none.
export type ChartBand = { label: string; ranges: (BandRange | undefined)[] }

/** What the hover says of a bucket in a chart's own words. */
export type ChartHover = {
  // In place of a series' value.
  value?: (bucket: number, series: number) => string
  // Below the values, as what they are worked out of.
  rows?: (bucket: number) => { label: string; value: string }[]
}

// For a line beside the series' own, which stays the quieter of the two: thinner than the theme's, and never thicker than
// in Pug.
export const quietWidth = (line: number | null) => 0.75 * Math.min(line ?? TODAYS_LINE, TODAYS_LINE)

// Dashed along its whole stroke, not by a dash tail, whose overlay upstream re-measures on its own deps only, so it kept
// a stale plot after a y-domain tween or a height change. The area chart takes it as a series like any dataKey child.
export const compareLineProps = (stroke: string, line: number | null) =>
  ({
    connectNulls: false,
    curve: SERIES_CURVE,
    dataKey: COMPARE_KEY,
    fadeEdges: false,
    showHighlight: false,
    stroke,
    strokeDasharray: '6,4',
    strokeWidth: quietWidth(line),
  }) satisfies LineProps

// A bucket with no value, as where a formula divides by zero. The vendored path drops NaN, but its hover reads NaN as a
// number and scales it to the top of the plot: null skips both.
const plotted = (value: number) => (Number.isNaN(value) ? null : value)

// Prep shared by the vendored-chart wrappers (area, line, bar). `date` stays a
// real Date: the wrappers inject the formatted labels via the context override.
export const useVendoredChartPrep = (
  data: ChartPoint[],
  seriesNames: string[],
  seriesColors: SeriesColor[],
  granularity: Granularity,
  timeZone: string,
  {
    valueFormat,
    comparison,
    band,
    goals = [],
    trends = [],
    counted,
    end,
    hover,
  }: {
    valueFormat?: ValueFormat
    comparison?: ChartComparison
    band?: ChartBand
    goals?: readonly Goal[]
    trends?: Trends
    counted?: Counted
    // In place of `counted`, where a bucket can still rise after it is over.
    end?: OpenEnd
    hover?: ChartHover
  } = {},
) => {
  // A trend's lower end can be under 0, where the axis of a count shouldn't go.
  const tops = trends.flatMap(trend => (trend ? [Math.max(trend.start, trend.end)] : []))
  const [goalLow, goalHigh] = extent([...goals.map(goal => goal.value), ...tops])
  const chartData = useMemo(() => {
    let warned = false
    return data.map((point, index) => {
      if (!warned && point.values.length !== seriesNames.length) {
        console.error(
          'Chart data misalignment: expected',
          seriesNames.length,
          'values per point, got',
          point.values.length,
        )
        warned = true
      }

      const row: Record<string, unknown> = { date: point.date }
      seriesNames.forEach((_, si) => {
        row[`series${si}`] = plotted(point.values[si] ?? 0)
      })
      if (comparison) row[COMPARE_KEY] = plotted(comparison.values[index] ?? 0)
      const range = band?.ranges[index]
      if (range) {
        row[BAND_LOW_KEY] = range.low
        row[BAND_HIGH_KEY] = range.high
        if (range.low === range.high) row[BAND_FLAT_KEY] = range.low
      }
      if (goalLow !== undefined) {
        row[GOAL_LOW_KEY] = goalLow
        row[GOAL_HIGH_KEY] = goalHigh
      }
      if (point.pending) row[PENDING_KEY] = true
      return row
    })
  }, [data, seriesNames, comparison, band, goalLow, goalHigh])

  const open = useMemo(() => {
    const dates = data.map(({ date }) => date)
    const has = (index: number, si: number) => Number.isFinite(data[index]?.values[si])
    const found = end ?? openEnd(dates, counted, start => nextZoneBucket(start, granularity, timeZone))
    if (!found) return undefined
    const { from } = found
    // A rolling average has no value where a bucket isn't over, so its line stops short of there.
    if (!end && !data.slice(from).some(({ values }) => values.some(Number.isFinite))) return undefined
    const dotted = seriesNames.map((_, si) => dates.some((_, i) => i >= from && has(i - 1, si) && has(i, si)))
    return { ...found, dotted }
  }, [data, seriesNames, counted, end, granularity, timeZone])

  // Without this the tooltip prints the raw dataKey ("series0"): the vendored
  // chart has no equivalent of recharts' chartConfig label map.
  //
  // Comparison row after the series, then the band's, a chart's own, and last what is still counting: the tooltip colors
  // its hover dots from these rows by position, in child order, and those after the comparison have no dot.
  const tooltipRows = useCallback(
    (point: Record<string, unknown>, now?: Date) => {
      const value = (v: unknown, room: Room = 'full') =>
        point[PENDING_KEY] ? '\u2013' : formatValue(v === null ? Number.NaN : Number(v ?? 0), valueFormat, room)
      const bucket = data.findIndex(({ date }) => date === point.date)
      const rows = seriesNames.map((name, si) => ({
        color: seriesColors[si]?.line ?? '',
        label: name,
        value: hover?.value ? hover.value(bucket, si) : value(point[`series${si}`]),
      }))
      if (comparison) {
        rows.push({ color: comparison.color.line, label: comparison.label, value: value(point[COMPARE_KEY]) })
      }
      if (band && point[BAND_LOW_KEY] !== undefined) {
        // Short, as on the axis: beside the pointer, a phone's chart has no room for two full numbers.
        const low = value(point[BAND_LOW_KEY], 'short')
        const high = value(point[BAND_HIGH_KEY], 'short')
        rows.push({
          color: fadedColor(seriesColors[0]?.line ?? ''),
          label: band.label,
          value: low === high ? low : t`${low} to ${high}`,
        })
      }
      rows.push(...(hover?.rows?.(bucket) ?? []).map(row => ({ color: '', ...row })))
      if (open && bucket >= open.from && !point[PENDING_KEY]) {
        rows.push({ color: '', label: openBucketText(open, bucket, timeZone, now), value: '' })
      }
      return rows
    },
    [data, seriesNames, seriesColors, comparison, band, valueFormat, hover, open, timeZone],
  )
  const formatTick = useCallback((value: number) => formatAxisValue(value, valueFormat), [valueFormat])

  // Bucket labels must render in the project's reporting zone to match the
  // server-computed bucket boundaries, and vary by granularity. The axis and the
  // hover pill want different detail: the axis stays terse to fit, while the pill
  // has to say which day an hour bucket lands on (an hourly range spans up to 14).
  const axisNeedsDay = useMemo(
    () =>
      granularity === Granularity.HOUR &&
      spansMultipleDays(
        data.map(p => p.date),
        timeZone,
      ),
    [data, granularity, timeZone],
  )

  const dateLabelFormatters = useMemo(
    () => ({
      axis: (date: Date) => formatAxisDate(date, granularity, timeZone, axisNeedsDay),
      tooltip: (date: Date) => formatTooltipDate(date, granularity, timeZone),
      title: (date: Date) => formatTooltipTitle(date, granularity, timeZone),
      within: (date: Date, start: Date) => formatWithinBucket(date, start, granularity, timeZone),
      bucketEnd: (start: Date) => nextZoneBucket(start, granularity, timeZone),
    }),
    [granularity, timeZone, axisNeedsDay],
  )

  return { chartData, tooltipRows, formatTick, dateLabelFormatters, hasGoalKeys: goalLow !== undefined, open }
}
