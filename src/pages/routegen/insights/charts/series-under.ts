import { useChartStable, useSettledYScale } from '@/components/charts/chart-context'
import { localPoint } from '@/components/charts/local-point'
import { computeSeriesBarLayout } from '@/components/charts/series-bar'
import { computeSeriesBarWidth } from '@/components/charts/series-bar-layout'
import { stackSegmentPosition } from '@/components/charts/y-domain-utils'
import type { Bucket } from './annotation-buckets'

export type Point = { x: number; y: number }
export type Box = { left: number; top: number; width: number; height: number }

// How far off a line, or past a bar's end, a pointer still counts as on it, in px.
const REACH = 16
// How much nearer a line has to be than the next one, in px. Two that meet can't be told apart.
const CLEAR = 4

const distanceTo = (at: Point, from: Point, to: Point) => {
  const [dx, dy] = [to.x - from.x, to.y - from.y]
  const along = ((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1)
  const part = Math.min(1, Math.max(0, along))
  return Math.hypot(at.x - from.x - part * dx, at.y - from.y - part * dy)
}

// Which line a pointer is on, by index. A line is its points in order, with undefined for each gap.
export const lineUnder = (at: Point, lines: readonly (readonly (Point | undefined)[])[]) => {
  const distances = lines.map(line =>
    Math.min(
      ...line.map((point, i) => (point ? distanceTo(at, point, line[i + 1] ?? point) : Number.POSITIVE_INFINITY)),
    ),
  )
  const nearest = Math.min(...distances)
  if (nearest > REACH || distances.filter(distance => distance < nearest + CLEAR).length !== 1) return undefined
  return distances.indexOf(nearest)
}

// Which bar a pointer is on, by index. A bar among others beside it is easier to hit than its height would make it. A
// stack's pieces share one column, so there a pointer is on one of them or on none.
export const barUnder = (at: Point, bars: readonly (Box | undefined)[], stacked: boolean) => {
  const reach = stacked ? 0 : REACH
  const index = bars.findIndex(
    bar =>
      bar &&
      bar.height > 0 &&
      at.x >= bar.left &&
      at.x <= bar.left + bar.width &&
      at.y >= bar.top - reach &&
      at.y <= bar.top + bar.height + reach,
  )
  return index < 0 ? undefined : index
}

// Tells which of the chart's first `count` series a pointer is on, by index, in the bucket it picks. The bars are laid
// out by the chart's own functions, so they are where it draws them.
export const useSeriesUnder = (count: number) => {
  const chart = useChartStable()
  const yScale = useSettledYScale()
  const { data, xScale, xAccessor, margin, composedBarDataKeys: barKeys, composedStackOffsets } = chart
  const keys = Array.from({ length: count }, (_, i) => `series${i}`)

  const linesOf = () =>
    keys.map(key =>
      data.map(row => {
        const value = row[key]
        return typeof value === 'number' ? { x: xScale(xAccessor(row)), y: yScale(value) } : undefined
      }),
    )

  const barsOf = (rowIndex: number, barKeys: string[]) => {
    const row = data[rowIndex]
    const { innerWidth, innerHeight, columnWidth, composedBarSize, composedMaxBarSize } = chart
    const { composedStacked: stacked = false, composedBarGap: gap = 4, composedStackGap: stackGap = 0 } = chart
    const seriesCount = barKeys.length
    const barWidth = computeSeriesBarWidth({
      innerWidth,
      dataLength: data.length,
      columnWidth,
      seriesCount,
      composedBarSize,
      composedMaxBarSize,
      composedBarGap: gap,
      stacked,
    })
    return keys.map((dataKey, i) => {
      const value = row[dataKey]
      if (typeof value !== 'number') return undefined
      const position = stacked ? stackSegmentPosition(row, barKeys, dataKey) : { index: i, isLast: false }
      const { barLeft, barHeight, valueY } = computeSeriesBarLayout({
        stacked,
        composedStackOffsets,
        rowIndex,
        dataKey,
        value,
        yScale,
        innerHeight,
        xCenter: xScale(xAccessor(row)),
        barWidth,
        seriesCount,
        gap,
        seriesIndex: position.index,
        stackGap,
        isLastSeries: position.isLast,
        radius: 0,
      })
      return { left: barLeft, top: valueY, width: barWidth, height: barHeight }
    })
  }

  return (e: MouseEvent, { start }: Bucket) => {
    const point = localPoint(e)
    if (!point) return undefined
    const at = { x: point.x - margin.left, y: point.y - margin.top }
    if (!barKeys) return lineUnder(at, linesOf())
    const rowIndex = data.findIndex(row => xAccessor(row).getTime() === start.getTime())
    return rowIndex < 0 ? undefined : barUnder(at, barsOf(rowIndex, barKeys), chart.composedStacked === true)
  }
}
