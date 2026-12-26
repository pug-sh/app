import { useMemo } from 'react'
import {
  type ChartStableContextValue,
  chartCssVars,
  useChartStable,
  useSettledYScale,
  useYScale,
} from '@/components/charts/chart-context'
import { computeSeriesBarRevealClipPadding, computeSeriesBarWidth } from '@/components/charts/series-bar-layout'
import type { Goal } from '../analysis'
import { formatValue, type ValueFormat } from '../value-format'
import { GOAL_HIGH_KEY, GOAL_LOW_KEY } from './common'
import { labelWidth, rootScale } from './helpers'
import { useSpacedBars } from './series-bar'

const LABEL_HEIGHT = 16 // of text-xs, at the browser's default font size
const LABEL_GAP = 8

type Box = { left: number; right: number; top: number; bottom: number }

const shorten = (text: string, room: number) => {
  if (labelWidth(text) <= room) return text
  for (let end = text.length - 1; end > 0; end--) {
    const cut = `${text.slice(0, end).trimEnd()}…`
    if (labelWidth(cut) <= room) return cut
  }
  return ''
}

// Where the series are: a box for each bucket's bars, or for a line between two buckets, which SERIES_CURVE keeps
// between their values.
const seriesBoxes = (chart: ChartStableContextValue, yScale: (value: number) => number): Box[] => {
  const { data, lines, xScale, xAccessor, composedBarDataKeys, composedStackOffsets } = chart
  const xs = data.map(row => xScale(xAccessor(row)) ?? 0)
  const values = (row: number, keys: readonly string[]) =>
    keys.map(key => data[row][key]).filter((value): value is number => Number.isFinite(value))
  const spanning = (left: number, right: number, ends: number[]) => {
    const ys = ends.map(yScale)
    return { left, right, top: Math.min(...ys), bottom: Math.max(...ys) }
  }

  if (composedBarDataKeys?.length) {
    const size = {
      ...chart,
      dataLength: data.length,
      seriesCount: composedBarDataKeys.length,
      stacked: chart.composedStacked,
      gap: chart.composedBarGap,
    }
    const half = computeSeriesBarRevealClipPadding({ ...size, barWidth: computeSeriesBarWidth(size) })
    return xs.map((x, row) => {
      const bars = values(row, composedBarDataKeys)
      const sum = (sign: number) => bars.reduce((total, value) => total + Math.max(value * sign, 0), 0) * sign
      const ends = composedStackOffsets ? [sum(1), sum(-1)] : [0, ...bars]
      return spanning(x - half, x + half, ends)
    })
  }
  return lines.flatMap(({ dataKey }) =>
    xs.slice(1).flatMap((x, row) => {
      const ends = [...values(row, [dataKey]), ...values(row + 1, [dataKey])]
      return ends.length > 0 ? spanning(xs[row], x, ends) : []
    }),
  )
}

// The first spot from the left that covers none of `boxes`.
const firstGap = (boxes: Box[], width: number) =>
  boxes
    .toSorted((a, b) => a.left - b.left)
    .reduce((left, box) => (box.left < left + width + LABEL_GAP && box.right > left ? box.right + LABEL_GAP : left), 0)

// Each goal's label, on its line where no series runs under it, or at the left end when they leave it no room. One that
// has none even beside the other labels goes without.
const placeLabels = (
  goals: readonly Goal[],
  valueFormat: ValueFormat | undefined,
  yScale: (value: number) => number,
  width: number,
  series: Box[],
) => {
  const placed: (Box & { value: number; text: string })[] = []
  const height = LABEL_HEIGHT * rootScale()
  for (const { label, value } of goals) {
    const number = formatValue(value, valueFormat, 'full')
    // Half of the plot at most, so two close goals fit side by side.
    const name = shorten(label, (width - LABEL_GAP) / 2 - labelWidth(` · ${number}`))
    const text = name ? `${name} · ${number}` : number
    const textWidth = labelWidth(text)
    const y = yScale(value)
    const row = { top: y - height / 2, bottom: y + height / 2 }
    const inRow = (boxes: Box[]) => boxes.filter(box => box.top < row.bottom && box.bottom > row.top)
    const labels = inRow(placed.filter(other => other.text))
    let left = firstGap([...inRow(series), ...labels], textWidth)
    if (left + textWidth > width) left = firstGap(labels, textWidth)
    const right = left + textWidth
    placed.push({ ...row, value, left, right, text: right <= width ? text : '' })
  }
  return placed
}

const useGoalLabels = (goals: readonly Goal[], valueFormat: ValueFormat | undefined) => {
  const chart = useSpacedBars()
  const yScale = useSettledYScale()
  return useMemo(() => {
    const [bottom, top] = yScale.domain()
    // A percent stack's axis ends at 100%, whatever its goals.
    const shown = goals.filter(({ value }) => value >= bottom && value <= top)
    return placeLabels(shown, valueFormat, yScale, chart.innerWidth, seriesBoxes(chart, yScale))
  }, [chart, yScale, goals, valueFormat])
}

// The keys are for the chart shell, which reads them off the element.
export function GoalLines({
  goals,
  valueFormat,
}: {
  goals: readonly Goal[]
  valueFormat?: ValueFormat
  upperKey: typeof GOAL_HIGH_KEY
  lowerKey: typeof GOAL_LOW_KEY
  showInTooltip: false
}) {
  const { innerWidth } = useChartStable()
  const yScale = useYScale()
  const labels = useGoalLabels(goals, valueFormat)

  return (
    <g className="goal-lines" pointerEvents="none">
      {labels.map(({ value }, i) => (
        <line
          key={i}
          x2={innerWidth}
          y1={yScale(value)}
          y2={yScale(value)}
          stroke="var(--muted-foreground)"
          strokeDasharray="6,4"
          strokeWidth={1.5}
        />
      ))}
      {labels.map(({ value, text, left, right, top, bottom }, i) =>
        text ? (
          <g key={i} transform={`translate(${left} ${yScale(value)})`}>
            <rect
              x={-LABEL_GAP / 2}
              y={(top - bottom) / 2}
              width={right - left + LABEL_GAP}
              height={bottom - top}
              rx={3}
              fill={chartCssVars.background}
              opacity={0.85}
            />
            <text dominantBaseline="central" className="fill-foreground font-medium text-xs">
              {text}
            </text>
          </g>
        ) : null,
      )}
    </g>
  )
}

// The shell goes by name: it widens the y range to the values under this one's keys, as it does for a band.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
GoalLines.displayName = 'Band'

export const GOAL_KEYS = { upperKey: GOAL_HIGH_KEY, lowerKey: GOAL_LOW_KEY, showInTooltip: false } as const
