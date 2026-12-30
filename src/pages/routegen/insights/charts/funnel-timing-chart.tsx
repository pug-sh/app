import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'
import { OptionChip } from '@/components/option-chip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getIndexedColor, getSeriesColor } from '@/lib/event-colors'
import { sentenceGap } from '@/lib/intl'
import { isEstimated, timingRow } from '../funnel-timing'
import { disambiguateLabels } from '../helpers'
import type { FunnelSeriesData } from './funnel-chart'
import { BoxPlot } from './funnel-timing-box-plot'
import { FunnelTimingTable } from './funnel-timing-table'

export function FunnelTimingChart({ series, hasBreakdown }: { series: FunnelSeriesData[]; hasBreakdown: boolean }) {
  const themeRevision = useAtomValue(themeRevisionAtom)
  const [step, setStep] = useState(1)
  const { steps } = series[0]
  const transitions = useMemo(() => {
    const names = disambiguateLabels(steps.map(({ name }) => name))
    return names.slice(1).map((name, i) => ({ label: `${names[i]} → ${name}`, value: i + 1 }))
  }, [steps])
  const picked = transitions[step - 1] ?? transitions[0]
  const rows = useMemo(
    () =>
      hasBreakdown
        ? series.map(({ label, steps }, i) => timingRow(steps[picked.value], label, getIndexedColor(i).line))
        : transitions.map(({ label, value }) =>
            timingRow(steps[value], label, getSeriesColor(steps[value].name, value).line),
          ),
    [hasBreakdown, series, steps, transitions, picked, themeRevision],
  )

  return (
    <div className="space-y-3" role="group" aria-label={t`Conversion time distribution`}>
      {hasBreakdown && transitions.length > 1 && (
        <div className="print:hidden">
          <OptionChip
            label={t`transition`}
            options={transitions}
            value={picked.value}
            onChange={setStep}
            translate="no"
          />
        </div>
      )}
      {rows.every(({ timed }) => timed === 0) ? (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          <Trans>No conversions in this selection.</Trans>
        </p>
      ) : (
        <figure className="space-y-3" aria-label={t`Conversion time box plot`}>
          {rows.some(({ times }) => times) && <BoxPlot rows={rows} />}
          <figcaption className="text-xs text-muted-foreground">
            <Trans>Time between steps on a logarithmic scale.</Trans>
            {sentenceGap()}
            <Trans>Boxes show the middle 50%. Whiskers show the full range.</Trans>
            {rows.some(isEstimated) && (
              <span>
                {sentenceGap()}
                <Trans>Quartiles for larger groups are estimated from samples.</Trans>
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
            caption={hasBreakdown ? <span translate="no">{picked.label}</span> : <Trans>Time from previous step</Trans>}
            hasBreakdown={hasBreakdown}
          />
        </figure>
      )}
    </div>
  )
}
