import { t } from '@lingui/core/macro'
import type { FunnelResult, FunnelSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import type { FunnelSeriesData } from './charts/funnel-chart'
import { breakdownLabel, disambiguateLabels, isOthersBreakdown, seriesName, sortFunnelSteps, stepName } from './helpers'

/**
 * A funnel's parts in the order that every view and the exported file have them: the one most people started in first,
 * and by name where as many did. "(others)" is last, whatever its size. The server sends that first, then the rest by
 * value.
 *
 * Everybody in a part got to the step that a split goes by, so the parts have the steps from that one on. Whoever never
 * got there comes after them all, with the steps before it.
 */
export const toFunnelSeriesData = (result: FunnelResult | undefined, kindOrder: string[]): FunnelSeriesData[] => {
  if (!result) return []
  const splitStep = result.breakdownStep || 1
  // An event can be a step twice, and has to keep its number where the first of the two isn't drawn.
  const stepLabels = disambiguateLabels(kindOrder.map((kind, i) => kind || stepName(i + 1)))
  const stepsOf = ({ steps }: FunnelSeries): FunnelSeriesData['steps'] => {
    const sorted = sortFunnelSteps(steps, kindOrder)
    return splitStep === 1 ? sorted : sorted.map((step, i) => ({ ...step, label: stepLabels[i] }))
  }

  const split = result.series.filter(({ beforeBreakdownStep }) => !beforeBreakdownStep)
  // Numbered in the server's order. In that by size, two that read the same would swap names as their sizes change, and
  // what somebody has hidden goes by name.
  const labels = disambiguateLabels(split.map(({ breakdown }, i) => breakdownLabel(breakdown, seriesName(i + 1))))
  const parts = split.map((series, i) => {
    const steps = stepsOf(series).slice(splitStep - 1)
    return {
      label: labels[i],
      breakdown: series.breakdown,
      steps,
      started: steps[0]?.count ?? 0,
      isRest: isOthersBreakdown(series.breakdown),
    }
  })
  parts.sort((a, b) => Number(a.isRest) - Number(b.isRest) || b.started - a.started || a.label.localeCompare(b.label))

  const before = result.series.filter(({ beforeBreakdownStep }) => beforeBreakdownStep)
  const splitName = stepLabels[splitStep - 1] ?? stepName(splitStep)
  return [
    ...parts.map(({ label, breakdown, steps, isRest }, i) => ({
      label,
      breakdown,
      steps,
      ...(splitStep > 1 && { firstStep: splitStep }),
      // By its place among all of them, so it stays the same whichever are drawn.
      color: (isRest ? OTHERS_SERIES_COLOR : getIndexedColor(i)).dot,
    })),
    ...before.map(series => ({
      label: t`Never got to ${splitName}`,
      steps: stepsOf(series).slice(0, splitStep - 1),
      neverGotTo: splitName,
      color: OTHERS_SERIES_COLOR.dot,
    })),
  ]
}
