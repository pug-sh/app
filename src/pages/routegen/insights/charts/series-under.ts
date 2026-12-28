import { line } from 'd3-shape'
import { useSettledYScale } from '@/components/charts/chart-context'
import { localPoint } from '@/components/charts/local-point'
import { computeSeriesBarLayout } from '@/components/charts/series-bar'
import { computeSeriesBarWidth } from '@/components/charts/series-bar-layout'
import { stackSegmentPosition } from '@/components/charts/y-domain-utils'
import type { Bucket } from './annotation-buckets'
import { SERIES_CURVE } from './common'
import { useSpacedBars } from './series-bar'

export type Point = { x: number; y: number }
export type Box = { left: number; top: number; width: number; height: number }

// How far off a line, or past a bar's end, a pointer still counts as on it, in px.
const REACH = 16
// How much nearer a line has to be than the next one, in px. Two that meet can't be told apart.
const CLEAR = 4
// A bend between two points is measured as this many straight pieces, each within a px of it.
const PIECES = 32

const distanceTo = (at: Point, from: Point, to: Point) => {
  const [dx, dy] = [to.x - from.x, to.y - from.y]
  const along = ((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1)
  const part = Math.min(1, Math.max(0, along))
  return Math.hypot(at.x - from.x - part * dx, at.y - from.y - part * dy)
}

// Where a cubic curve is after a part of its way, along x or y, by its start, its two handles and its end.
const along = (part: number, start: number, first: number, second: number, end: number) => {
  const rest = 1 - part
  return rest ** 3 * start + 3 * rest ** 2 * part * first + 3 * rest * part ** 2 * second + part ** 3 * end
}

// How far a pointer is from a line as the chart draws it, which is by a curve through its points.
const distanceToLine = (at: Point, points: readonly (Point | undefined)[]) => {
  let nearest = Number.POSITIVE_INFINITY
  let last: Point = { x: 0, y: 0 }
  const goTo = (x: number, y: number) => {
    nearest = Math.min(nearest, distanceTo(at, last, { x, y }))
    last = { x, y }
  }
  // All that a curve draws with.
  const pen = {
    moveTo: (x: number, y: number) => {
      last = { x, y }
      goTo(x, y)
    },
    lineTo: goTo,
    bezierCurveTo: (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
      const from = last
      for (let piece = 1; piece <= PIECES; piece++) {
        const part = piece / PIECES
        goTo(along(part, from.x, x1, x2, x), along(part, from.y, y1, y2, y))
      }
    },
    closePath: () => {},
  }
  line<Point | undefined>()
    .defined(point => point !== undefined)
    .x(point => point?.x ?? 0)
    .y(point => point?.y ?? 0)
    .curve(SERIES_CURVE)
    .context(pen as unknown as CanvasRenderingContext2D)(points)
  return nearest
}

// Which line a pointer is on, by index. A line is its points in order, with undefined for each gap.
export const lineUnder = (at: Point, lines: readonly (readonly (Point | undefined)[])[]) => {
  const distances = lines.map(points => distanceToLine(at, points))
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
  const chart = useSpacedBars()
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
