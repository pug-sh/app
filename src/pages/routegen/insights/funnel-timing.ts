import { t } from '@lingui/core/macro'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { boxPlotStats } from '@/components/charts/box-plot'
import { formatCount } from '@/lib/intl'
import type { FunnelSeriesData } from './charts/funnel-chart'
import { durationSeconds } from './funnel-options'
import { formatValue } from './value-format'

type FunnelStep = FunnelSeriesData['steps'][number]
export type TimingPlot = 'violin' | 'box'

/** How long people took to one step, in seconds. */
export type TimingRow = {
  label: string
  color: string
  /** How many people's times there are. Undefined where the server counted people and sent no times. */
  timed?: number
  /** Those times, the shortest first. Of many people it is a sample, with the shortest and the longest in it. */
  sample: number[]
  times?: { min: number; q1: number; median: number; q3: number; p95?: number; max: number }
}

const timedPeople = ({ timing }: FunnelStep) =>
  (timing?.distribution ?? []).reduce((people, { count }) => people + Number(count), 0)

export const timingRow = (step: FunnelStep, label: string, color: string): TimingRow => {
  const { count, timing } = step
  const sample = timing?.sampleSeconds ?? []
  if (sample.length === 0) return { label, color, timed: count > 0 ? undefined : 0, sample }
  const { boxMin, boxQ1, boxMedian, boxQ3, boxMax } = boxPlotStats(sample, 'minmax')
  return {
    label,
    color,
    timed: timedPeople(step),
    sample,
    times: {
      min: boxMin,
      q1: boxQ1,
      median: durationSeconds(timing?.median) ?? boxMedian,
      q3: boxQ3,
      p95: durationSeconds(timing?.p95),
      max: boxMax,
    },
  }
}

/** Whether its quartiles are worked out from only some of the times. */
export const isEstimated = ({ timed = 0, sample }: TimingRow) => timed > sample.length

const hasSample = ({ timing }: FunnelStep) => !!timing?.sampleSeconds.length

/** Whether a plot shows any of its times. It leaves out whoever never got to the step that splits the funnel. */
export const drawsTimes = ({ neverGotTo, steps }: Pick<FunnelSeriesData, 'neverGotTo' | 'steps'>) =>
  !neverGotTo && steps.some(hasSample)

/** Whether an older server answered, which measures times and doesn't send any of them. */
export const lacksSamples = (series: readonly Pick<FunnelSeriesData, 'steps'>[]) =>
  series.some(({ steps }) => steps.some(step => timedPeople(step) > 0 && !hasSample(step)))

export const formatSeconds = (seconds: number) =>
  formatValue(seconds, { kind: VisualizationOptions_YAxisFormat.DURATION_SECONDS }, 'short')

const orDash = (seconds: number | undefined) => (seconds === undefined ? '–' : formatSeconds(seconds))

/**
 * What the table says of a row, and a hover card, which has room to say which of them are estimated. `short` is for a plot
 * that shows neither ends nor quartiles.
 */
export const timingNumbers = (row: TimingRow, { saysEstimated = false, short = false } = {}) => {
  const { timed, times } = row
  const estimated = saysEstimated && isEstimated(row)
  const people = { label: t`Timed conversions`, value: timed === undefined ? '–' : formatCount(timed) }
  const median = { label: t`Median`, value: orDash(times?.median) }
  const p95 = { label: t`95th percentile`, value: orDash(times?.p95) }
  if (short) return [people, median, p95]
  return [
    people,
    { label: t`Minimum`, value: orDash(times?.min) },
    { label: estimated ? t`25th percentile (est.)` : t`25th percentile`, value: orDash(times?.q1) },
    median,
    { label: estimated ? t`75th percentile (est.)` : t`75th percentile`, value: orDash(times?.q3) },
    p95,
    { label: t`Maximum`, value: orDash(times?.max) },
  ]
}
