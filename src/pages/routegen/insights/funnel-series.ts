import type { FunnelSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { breakdownLabel, disambiguateLabels, isOthersBreakdown, seriesName, sortFunnelSteps } from './helpers'

/**
 * A funnel's parts in the order that every view and the exported file have them: the one most people started in first,
 * and by name where as many did. "(others)" is last, whatever its size. The server sends that first, then the rest by
 * value.
 */
export const funnelParts = (series: readonly FunnelSeries[], kindOrder: string[]) => {
  // Numbered in the server's order. In that by size, two that read the same would swap names as their sizes change, and
  // what somebody has hidden goes by name.
  const labels = disambiguateLabels(series.map(({ breakdown }, i) => breakdownLabel(breakdown, seriesName(i + 1))))
  const parts = series.map(({ breakdown, steps, points }, i) => {
    const sorted = sortFunnelSteps(steps, kindOrder)
    return {
      label: labels[i],
      breakdown,
      steps: sorted,
      points,
      started: sorted[0]?.count ?? 0,
      isRest: isOthersBreakdown(breakdown),
    }
  })
  parts.sort((a, b) => Number(a.isRest) - Number(b.isRest) || b.started - a.started || a.label.localeCompare(b.label))
  return parts.map(({ isRest, ...part }, i) => ({
    ...part,
    // By its place among all of them, so it stays the same whichever are drawn.
    color: isRest ? OTHERS_SERIES_COLOR : getIndexedColor(i),
  }))
}

export const toFunnelSeriesData = (series: readonly FunnelSeries[], kindOrder: string[]) =>
  funnelParts(series, kindOrder).map(({ label, breakdown, steps, color }) => ({
    label,
    breakdown,
    steps,
    color: color.dot,
  }))
