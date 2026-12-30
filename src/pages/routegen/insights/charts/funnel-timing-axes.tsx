import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  chartCssVars,
  useChartPortalContainer,
  useChartStable,
  useSettledYScale,
  useYScale,
} from '@/components/charts/chart-context'
import { Grid } from '@/components/charts/grid'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatSeconds, type TimingRow } from '../funnel-timing'
import { AXIS_LABEL_MIN_GAP_PX, axisLabelWidth, labelWidth, rootScale } from './helpers'
import { nameLines } from './name-lines'

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const ROUND_TIMES = [
  ...[0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30],
  ...[1, 2, 5, 10, 30].map(minutes => minutes * MINUTE),
  ...[1, 3, 6, 12].map(hours => hours * HOUR),
  ...[1, 3, 7, 14, 30, 90, 365, 1000].map(days => days * DAY),
]
const MAX_LABELS = 10

const MARGIN = { top: 8, right: 24, bottom: 28 }
const NAME_GAP = 8
const LINE_HEIGHT = 16 // of text-xs, at the browser's default font size
const LINES_GAP = 14
const MIN_ROW_HEIGHT = 36
const PLOT_HEIGHT = 20

/** The rows that have times, their names broken into lines, and a chart with room for those on the left. */
export const useTimingLayout = (rows: TimingRow[]) => {
  // More would leave too little room for the times.
  const room = useIsMobile() ? 116 : 220
  return useMemo(() => {
    const drawn = rows.flatMap(row => (row.times ? [{ ...row, times: row.times }] : []))
    const names = drawn.map(({ label }) => ({ name: label, lines: nameLines(label, room) }))
    const lines = names.map(({ lines }) => lines)
    const highest = Math.max(...lines.map(({ length }) => length)) * LINE_HEIGHT * rootScale()
    const rowHeight = Math.max(MIN_ROW_HEIGHT, highest + LINES_GAP)
    // A share of a row, which the chart also keeps free at either end.
    const barGap = 1 - PLOT_HEIGHT / rowHeight
    return {
      drawn,
      names,
      longest: Math.max(...drawn.map(({ times }) => times.max)),
      barGap,
      margin: { ...MARGIN, left: Math.ceil(Math.max(0, ...lines.flat().map(labelWidth))) + NAME_GAP },
      height: rowHeight * (drawn.length + barGap) + MARGIN.top + MARGIN.bottom,
    }
  }, [rows, room])
}

/**
 * Where a time stands. Most people take seconds or minutes and a few take days, so on an even scale one of those would
 * press all the others against the edge.
 */
export const placeOfTime = (seconds: number) => Math.log1p(seconds)

/** For a horizontal bar chart of such places: round times under it, with a line up from each, and the rows' names. */
export const TimingAxes = ({ longest, names }: Pick<ReturnType<typeof useTimingLayout>, 'longest' | 'names'>) => {
  const { barScale, containerRef, innerWidth, margin } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const scale = useYScale()
  const settled = useSettledYScale()
  if (!container || !barScale) return null

  const zero = { time: 0, label: formatSeconds(0) }
  const ticks = [zero]
  // Upstream's scale runs to 110 where every value is 0.
  for (const time of longest > 0 ? ROUND_TIMES : []) {
    const last = ticks.at(-1) ?? zero
    const label = formatSeconds(time)
    const at = settled(placeOfTime(time))
    if (at > innerWidth) break
    const room = (axisLabelWidth(last.label) + axisLabelWidth(label)) / 2 + AXIS_LABEL_MIN_GAP_PX
    if (at - settled(placeOfTime(last.time)) >= Math.max(room, innerWidth / MAX_LABELS)) ticks.push({ time, label })
  }

  return (
    <>
      <Grid
        horizontal={false}
        highlightRowValues={ticks.map(({ time }) => placeOfTime(time))}
        highlightRowStroke={chartCssVars.grid}
        highlightRowStrokeDasharray="4,4"
      />
      {createPortal(
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 text-xs">
          {ticks.map(({ time, label }) => (
            <div
              key={time}
              className="absolute flex w-0 justify-center"
              style={{ left: margin.left + scale(placeOfTime(time)), bottom: 12 }}
            >
              <span className="whitespace-nowrap text-chart-label">{label}</span>
            </div>
          ))}
          {names.map(({ name, lines }) => {
            const middle = (barScale(name) ?? 0) + barScale.bandwidth() / 2
            return (
              <span
                key={name}
                translate="no"
                className="absolute left-0 -translate-y-1/2 text-right whitespace-nowrap text-muted-foreground"
                style={{ top: margin.top + middle, width: margin.left - NAME_GAP }}
              >
                {lines.map((line, i) => (
                  <span key={i} className="block">
                    {line}
                  </span>
                ))}
              </span>
            )
          })}
        </div>,
        container,
      )}
    </>
  )
}

// The shell files it by name, and draws a grid beneath the rest.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
TimingAxes.displayName = 'Grid'
