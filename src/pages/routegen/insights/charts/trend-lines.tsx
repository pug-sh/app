import { chartCssVars, useChartStable, useYScale } from '@/components/charts/chart-context'
import { fadedColor, type SeriesColor } from '@/lib/event-colors'
import type { Trends } from '../trend'
import type { GOAL_KEYS } from './goal-lines'

// Solid, since dashes mean the earlier period or a target. The keys are for the chart shell, as GoalLines' are.
export function TrendLines({
  trends,
  colors,
  strokeWidth,
  halo = false,
}: {
  trends: Trends
  colors: readonly SeriesColor[]
  strokeWidth: number
  // Over bars, which have the line's own colour.
  halo?: boolean
} & typeof GOAL_KEYS) {
  const { xScale } = useChartStable()
  const yScale = useYScale()
  const [floor] = yScale.domain()

  return (
    <g className="trend-lines" pointerEvents="none" strokeLinecap="round">
      {trends.map((trend, si) => {
        if (!trend || Math.max(trend.start, trend.end) < floor) return null
        const { from, to, start, end } = trend
        const [left, right] = [xScale(from) ?? 0, xScale(to) ?? 0]
        // The line of a count can go under 0, where the axis ends. It is cut where it meets it.
        const meets = left + ((right - left) * (floor - start)) / (end - start)
        const line = {
          x1: start < floor ? meets : left,
          x2: end < floor ? meets : right,
          y1: yScale(Math.max(start, floor)),
          y2: yScale(Math.max(end, floor)),
        }
        return (
          <g key={si}>
            {halo ? (
              <line className="trend-halo" {...line} stroke={chartCssVars.background} strokeWidth={strokeWidth + 3} />
            ) : null}
            <line {...line} stroke={fadedColor(colors[si]?.line ?? '')} strokeWidth={strokeWidth} />
          </g>
        )
      })}
    </g>
  )
}

// As GoalLines': the shell widens the y range to the values under this name's keys.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
TrendLines.displayName = 'Band'
