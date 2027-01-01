import { t } from '@lingui/core/macro'
import type { FunnelResult, FunnelSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import type { NameOf } from '@/lib/saved-events'
import type { FunnelSeriesData } from './charts/funnel-chart'
import { breakdownLabel, disambiguateLabels, isOthersBreakdown, seriesName, sortFunnelSteps, stepName } from './helpers'

// An event can be a step twice, and has to keep its number where the first of the two isn't drawn.
const namesInAll = (kindOrder: string[], nameOf: NameOf) =>
  disambiguateLabels(kindOrder.map((kind, i) => nameOf(kind) || stepName(i + 1)))

/** The name of the step that splits a funnel, where that isn't the first. Its parts begin there. */
export const laterStep = ({ breakdownStep }: FunnelResult, kindOrder: string[], nameOf: NameOf) =>
  breakdownStep > 1 ? (namesInAll(kindOrder, nameOf)[breakdownStep - 1] ?? stepName(breakdownStep)) : undefined

const stepsOf = ({ steps }: FunnelSeries, { breakdownStep }: FunnelResult, kindOrder: string[], nameOf: NameOf) => {
  const sorted: FunnelSeriesData['steps'] = sortFunnelSteps(steps, kindOrder, nameOf)
  if (breakdownStep <= 1) return sorted
  const names = namesInAll(kindOrder, nameOf)
  return sorted.map((step, i) => ({ ...step, label: names[i] }))
}

/**
 * A funnel's parts in the order that every view and the exported file have them: the one most people started in first,
 * and by name where as many did. "(others)" is last, whatever its size. The server sends that first, then the rest by
 * value.
 *
 * Everybody in a part got to the step that a split goes by, so the parts have the steps from that one on.
 */
export const funnelParts = (result: FunnelResult, kindOrder: string[], nameOf: NameOf) => {
  const split = result.series.filter(({ beforeBreakdownStep }) => !beforeBreakdownStep)
  // Numbered in the server's order. In that by size, two that read the same would swap names as their sizes change, and
  // what somebody has hidden goes by name.
  const labels = disambiguateLabels(split.map(({ breakdown }, i) => breakdownLabel(breakdown, seriesName(i + 1))))
  const parts = split.map((series, i) => {
    const steps = stepsOf(series, result, kindOrder, nameOf).slice(Math.max(0, result.breakdownStep - 1))
    return {
      label: labels[i],
      breakdown: series.breakdown,
      steps,
      points: series.points,
      started: steps[0]?.count ?? 0,
      isRest: isOthersBreakdown(series.breakdown),
    }
  })
  parts.sort((a, b) => Number(a.isRest) - Number(b.isRest) || b.started - a.started || a.label.localeCompare(b.label))
  return parts.map(({ isRest, ...part }, i) => ({
    ...part,
    // By its place among all of them, so it stays the same whichever are drawn.
    color: isRest ? OTHERS_SERIES_COLOR : getIndexedColor(i),
  }))
}

/** The parts, and after them whoever never got to the step that splits the funnel, with the steps before it. */
export const toFunnelSeriesData = (
  result: FunnelResult | undefined,
  kindOrder: string[],
  nameOf: NameOf,
): FunnelSeriesData[] => {
  if (!result) return []
  const splitName = laterStep(result, kindOrder, nameOf)
  const parts = funnelParts(result, kindOrder, nameOf).map(({ label, breakdown, steps, color }) => ({
    label,
    breakdown,
    steps,
    ...(splitName && { firstStep: result.breakdownStep }),
    color: color.dot,
  }))
  if (!splitName) return parts
  const before = result.series.filter(({ beforeBreakdownStep }) => beforeBreakdownStep)
  return [
    ...parts,
    ...before.map(series => ({
      label: t`Never got to ${splitName}`,
      steps: stepsOf(series, result, kindOrder, nameOf).slice(0, result.breakdownStep - 1),
      neverGotTo: splitName,
      color: OTHERS_SERIES_COLOR.dot,
    })),
  ]
}
