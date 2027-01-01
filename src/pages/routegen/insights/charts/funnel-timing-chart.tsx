import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'
import { OptionChip } from '@/components/option-chip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { sentenceGap } from '@/lib/intl'
import { isEstimated, type TimingPlot, timingRow } from '../funnel-timing'
import { disambiguateLabels } from '../helpers'
import type { FunnelSeriesData } from './funnel-chart'
import { BoxPlot } from './funnel-timing-box-plot'
import { FunnelTimingTable } from './funnel-timing-table'
import { MIN_VIOLIN_SAMPLES, ViolinPlot } from './funnel-timing-violin'

export function FunnelTimingChart({
  series,
  hasBreakdown,
  plot,
  onPlotChange,
}: {
  series: FunnelSeriesData[]
  hasBreakdown: boolean
  plot: TimingPlot
  onPlotChange: (plot: TimingPlot) => void
}) {
  const themeRevision = useAtomValue(themeRevisionAtom)
  const [step, setStep] = useState(1)
  const { steps } = series[0]
  const transitions = useMemo(() => {
    const names = disambiguateLabels(steps.map(({ name, label = name }) => label))
    return names.slice(1).map((name, i) => ({ label: `${names[i]} → ${name}`, value: i + 1 }))
  }, [steps])
  // A funnel of one step has none.
  const picked = transitions.at(step - 1) ?? transitions.at(0)
  const rows = useMemo(
    () =>
      hasBreakdown && picked
        ? series.map(({ label, steps, color }) => timingRow(steps[picked.value], label, color))
        : transitions.map(({ label, value }) =>
            timingRow(steps[value], label, getSeriesColor(steps[value].kind ?? steps[value].name, value).line),
          ),
    [hasBreakdown, series, steps, transitions, picked, themeRevision],
  )
  const isDrawn = rows.some(({ times }) => times)
  const picksStep = hasBreakdown && !!picked && transitions.length > 1
  const isViolin = plot === 'violin'
  const plots: { label: string; value: TimingPlot }[] = [
    { label: t`Violin plot`, value: 'violin' },
    { label: t`Box plot`, value: 'box' },
  ]

  return (
    <div className="space-y-3" role="group" aria-label={t`Conversion time distribution`}>
      {(isDrawn || picksStep) && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {isDrawn && <OptionChip label={t`plot`} options={plots} value={plot} onChange={onPlotChange} />}
          {picksStep && (
            <OptionChip
              label={t`transition`}
              options={transitions}
              value={picked.value}
              onChange={setStep}
              translate="no"
            />
          )}
        </div>
      )}
      {rows.every(({ timed }) => timed === 0) ? (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          <Trans>No conversions in this selection.</Trans>
        </p>
      ) : (
        <figure
          className="space-y-3"
          aria-label={isViolin ? t`Conversion time violin plot` : t`Conversion time box plot`}
        >
          {isDrawn && (isViolin ? <ViolinPlot rows={rows} /> : <BoxPlot rows={rows} />)}
          <figcaption className="text-xs text-muted-foreground">
            <Trans>Time between steps on a logarithmic scale.</Trans>
            {sentenceGap()}
            {isViolin ? (
              <span>
                <Trans>
                  Wider sections show more common durations. Groups with fewer than {MIN_VIOLIN_SAMPLES} durations
                  appear as dots.
                </Trans>
              </span>
            ) : (
              <span>
                <Trans>Boxes show the middle 50%. Whiskers show the full range.</Trans>
              </span>
            )}
            {rows.some(isEstimated) && (
              <span>
                {sentenceGap()}
                {isViolin ? (
                  <Trans>Shapes for larger groups are estimated from samples.</Trans>
                ) : (
                  <Trans>Quartiles for larger groups are estimated from samples.</Trans>
                )}
              </span>
            )}
            {rows.some(({ timed }) => timed === undefined) && (
              <span>
                {sentenceGap()}
                <Trans>Some conversion timing data is unavailable.</Trans>
              </span>
            )}
          </figcaption>
          <FunnelTimingTable
            rows={rows}
            caption={
              hasBreakdown ? <span translate="no">{picked?.label}</span> : <Trans>Time from previous step</Trans>
            }
            hasBreakdown={hasBreakdown}
            short={isViolin}
          />
        </figure>
      )}
    </div>
  )
}
