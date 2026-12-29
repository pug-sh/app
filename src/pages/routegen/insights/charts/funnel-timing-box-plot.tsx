import type { Duration } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { FunnelSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Bar } from '@/components/charts/bar'
import { BarChart } from '@/components/charts/bar-chart'
import { BarTick, BarWhisker } from '@/components/charts/bar-whisker'
import { BarXAxis } from '@/components/charts/bar-x-axis'
import { boxPlotData } from '@/components/charts/box-plot'
import { useChart, useChartPortalContainer } from '@/components/charts/chart-context'
import { Grid } from '@/components/charts/grid'
import { ChartTooltip } from '@/components/charts/tooltip/chart-tooltip'

import { OptionChip } from '@/components/option-chip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getIndexedColor, getSeriesColor } from '@/lib/event-colors'
import { breakdownLabel, disambiguateLabels } from '../helpers'
import { formatValue } from '../value-format'
import { FunnelTimingViolin } from './funnel-timing-violin'

const TIME_FORMAT = { kind: VisualizationOptions_YAxisFormat.DURATION_SECONDS }
const formatTime = (seconds: number) => formatValue(seconds, TIME_FORMAT, 'short')
const durationSeconds = (duration: Duration | undefined) =>
  duration ? Number(duration.seconds) + duration.nanos / 1e9 : undefined

const TICKS = 3

// The vendored categorical axis is too narrow to show transition names.
function TransitionLabels() {
  const { barScale, barXAccessor, containerRef, data, margin } = useChart()
  const container = useChartPortalContainer(containerRef)
  if (!container || !barScale || !barXAccessor) return null

  return createPortal(
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 text-xs text-muted-foreground">
      {data.map(row => {
        const label = barXAccessor(row)
        const top = margin.top + (barScale(label) ?? 0) + barScale.bandwidth() / 2
        return (
          <span
            key={label}
            className="absolute -translate-y-1/2 truncate text-right"
            style={{ top, width: margin.left - 8 }}
          >
            {label}
          </span>
        )
      })}
    </div>,
    container,
  )
}

export function FunnelTimingBoxPlot({
  series,
  stepNames,
  hasBreakdown,
}: {
  series: FunnelSeries[]
  stepNames: string[]
  hasBreakdown: boolean
}) {
  const themeRevision = useAtomValue(themeRevisionAtom)
  const [step, setStep] = useState(1)
  const [plot, setPlot] = useState<'violin' | 'box'>('violin')
  const plots = [
    { label: t`Violin plot`, value: 'violin' },
    { label: t`Box plot`, value: 'box' },
  ] as const
  const transitions = useMemo(() => {
    const names = disambiguateLabels(stepNames)
    return names.slice(1).map((name, i) => ({ label: names[i] + ' → ' + name, value: i + 1 }))
  }, [stepNames])
  const selectedStep = step < stepNames.length ? step : 1
  const allConverters = t`All converters`
  const { data, missing } = useMemo(() => {
    const labels = disambiguateLabels(series.map(group => breakdownLabel(group.breakdown, allConverters)))
    const groups = hasBreakdown
      ? series.map((group, i) => ({
          label: labels[i],
          color: getIndexedColor(i).line,
          step: group.steps[selectedStep],
        }))
      : transitions.map(({ label, value }) => ({
          label,
          color: getSeriesColor(stepNames[value], value).line,
          step: series[0]?.steps[value],
        }))
    const rows = groups.flatMap(({ label, color, step }) => {
      const timing = step?.timing
      if (!timing?.sampleSeconds.length) return []
      return [
        {
          label,
          color,
          values: timing.sampleSeconds,
          count: timing.distribution.reduce((total, bucket) => total + bucket.count, 0n),
          median: durationSeconds(timing.median),
          p95: durationSeconds(timing.p95),
        },
      ]
    })
    // The sample preserves the observed endpoints even when the middle is sampled.
    const data = boxPlotData(rows, { whisker: 'minmax' }).map(row => ({
      ...row,
      median: row.median ?? row.boxMedian,
      estimated: row.count > BigInt(row.boxCount),
    }))
    const missing = groups.some(({ step }) => step && step.total > 0 && !step.timing?.sampleSeconds.length)
    return { data, missing }
  }, [allConverters, hasBreakdown, selectedStep, series, stepNames, transitions, themeRevision])

  const statistics = (point: Record<string, unknown>) => {
    return [
      [t`Minimum`, point.boxMin],
      [point.estimated ? t`25th percentile (est.)` : t`25th percentile`, point.boxQ1],
      [t`Median`, point.median],
      [point.estimated ? t`75th percentile (est.)` : t`75th percentile`, point.boxQ3],
      [t`95th percentile`, point.p95],
      [t`Maximum`, point.boxMax],
    ].flatMap(([label, value]) =>
      typeof value === 'number' ? [{ label: String(label), color: String(point.color), value: formatTime(value) }] : [],
    )
  }

  return (
    <div className="space-y-3" role="group" aria-label={t`Conversion time distribution`}>
      {(data.length > 0 || (hasBreakdown && transitions.length > 1)) && (
        <div className="flex flex-wrap items-center gap-2">
          {data.length > 0 && <OptionChip label={t`plot`} options={plots} value={plot} onChange={setPlot} />}
          {hasBreakdown && transitions.length > 1 && (
            <OptionChip label={t`transition`} options={transitions} value={selectedStep} onChange={setStep} />
          )}
        </div>
      )}
      {hasBreakdown && transitions.length === 1 && (
        <p className="text-xs text-muted-foreground">{transitions[0].label}</p>
      )}
      {data.length === 0 ? (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          {missing ? t`Conversion durations are unavailable for this selection.` : t`No conversions in this selection.`}
        </p>
      ) : plot === 'violin' ? (
        <FunnelTimingViolin rows={data} formatTime={formatTime} hasBreakdown={hasBreakdown} missing={missing} />
      ) : (
        <figure className="space-y-3" aria-label={t`Conversion time box plot`}>
          <div aria-hidden="true" style={{ height: Math.max(100, 40 * data.length + 36) }}>
            <BarChart
              aspectRatio="auto"
              barGap={0.45}
              className="h-full"
              data={data}
              margin={{ top: 8, right: 24, bottom: 28, left: 136 }}
              orientation="horizontal"
              xDataKey="label"
            >
              <Grid horizontal={false} numTicksColumns={TICKS} vertical />
              <BarWhisker colorKey="color" lowKey="boxMin" highKey="boxMax" />
              <Bar baseKey="boxQ1" colorKey="color" dataKey="boxQ3" lineCap={3} />
              <BarTick valueKey="median" stroke="var(--foreground)" />
              <TransitionLabels />
              <BarXAxis formatValue={formatTime} numTicks={TICKS} />
              <ChartTooltip rows={statistics} showDots={false} />
            </BarChart>
          </div>
          <figcaption className="text-xs text-muted-foreground">
            <Trans>Boxes show the middle 50%. Whiskers show the full range.</Trans>
            {data.some(row => row.estimated) && (
              <>
                {' '}
                <Trans>Quartiles for larger groups are estimated from samples.</Trans>
              </>
            )}
            {missing && (
              <>
                {' '}
                <Trans>Some conversion timing data is unavailable.</Trans>
              </>
            )}
            <ul className="sr-only">
              {data.map(row => (
                <li key={row.label}>
                  {row.label}.{' '}
                  {statistics(row)
                    .map(({ label, value }) => `${label} ${value}`)
                    .join(', ')}
                  .
                </li>
              ))}
            </ul>
          </figcaption>
        </figure>
      )}
    </div>
  )
}
