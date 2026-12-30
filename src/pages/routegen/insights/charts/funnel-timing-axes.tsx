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
import { formatSeconds } from '../funnel-timing'
import { AXIS_LABEL_MIN_GAP_PX, axisLabelWidth } from './helpers'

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

// The names of the rows stand on the left. On a phone they would leave too little room for the times.
const MARGIN = { top: 8, right: 24, bottom: 28, left: 136 }
const PHONE_MARGIN = { ...MARGIN, left: 96 }
export const useTimingMargin = () => (useIsMobile() ? PHONE_MARGIN : MARGIN)

/**
 * Where a time stands. Most people take seconds or minutes and a few take days, so on an even scale one of those would
 * press all the others against the edge.
 */
export const placeOfTime = (seconds: number) => Math.log1p(seconds)

/** For a horizontal bar chart of such places: round times under it, with a line up from each, and the rows' names. */
export const TimingAxes = ({ longest }: { longest: number }) => {
  const { barScale, barXAccessor, containerRef, data, innerWidth, margin } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const scale = useYScale()
  const settled = useSettledYScale()
  if (!container || !barScale || !barXAccessor) return null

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
          {data.map(row => {
            const name = barXAccessor(row)
            const middle = (barScale(name) ?? 0) + barScale.bandwidth() / 2
            return (
              <span
                key={name}
                translate="no"
                className="absolute left-0 line-clamp-2 -translate-y-1/2 text-right text-muted-foreground [overflow-wrap:anywhere]"
                style={{ top: margin.top + middle, width: margin.left - 8 }}
              >
                {name}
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
