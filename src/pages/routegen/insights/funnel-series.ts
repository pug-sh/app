import type { FunnelSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import type { NameOf } from '@/lib/saved-events'
import { breakdownLabel, disambiguateLabels, isOthersBreakdown, seriesName, sortFunnelSteps } from './helpers'

/**
 * A funnel's parts in the order that every view and the exported file have them: the one most people started in first,
 * and by name where as many did. "(others)" is last, whatever its size. The server sends that first, then the rest by
 * value.
 */
export const toFunnelSeriesData = (series: readonly FunnelSeries[], kindOrder: string[], nameOf: NameOf) => {
  // Numbered in the server's order. In that by size, two that read the same would swap names as their sizes change, and
  // what somebody has hidden goes by name.
  const labels = disambiguateLabels(series.map(({ breakdown }, i) => breakdownLabel(breakdown, seriesName(i + 1))))
  const parts = series.map(({ breakdown, steps }, i) => {
    const sorted = sortFunnelSteps(steps, kindOrder, nameOf)
    return {
      label: labels[i],
      breakdown,
      steps: sorted,
      started: sorted[0]?.count ?? 0,
      isRest: isOthersBreakdown(breakdown),
    }
  })
  parts.sort((a, b) => Number(a.isRest) - Number(b.isRest) || b.started - a.started || a.label.localeCompare(b.label))
  return parts.map(({ label, breakdown, steps, isRest }, i) => ({
    label,
    breakdown,
    steps,
    // By its place among all of them, so it stays the same whichever are drawn.
    color: (isRest ? OTHERS_SERIES_COLOR : getIndexedColor(i)).dot,
  }))
}
