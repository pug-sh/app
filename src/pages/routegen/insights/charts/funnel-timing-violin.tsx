import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo } from 'react'
import { BarChart } from '@/components/charts/bar-chart'
import { BarXAxis } from '@/components/charts/bar-x-axis'
import { BarYAxis } from '@/components/charts/bar-y-axis'
import { Grid } from '@/components/charts/grid'
import { Violin } from '@/components/charts/violin'
import { violinData } from '@/components/charts/violin-data'
import { numberFormat } from '@/lib/intl'

const MIN_VIOLIN_SAMPLES = 20
const TICKS = 4

// Register the violin's range with this version of BarChart through dataKey and baseKey.
const violinSeries = Violin.__barSeries({})
const TimingViolin = ({ stroke }: typeof violinSeries) => (
  <Violin colorKey="color" stroke={stroke} medianDot animate={false} />
)

type TimingRow = {
  label: string
  color: string
  values: number[]
  count: bigint
  median: number | null | undefined
  p95: number | undefined
}

export function FunnelTimingViolin({
  rows,
  formatTime,
  hasBreakdown,
  missing,
}: {
  rows: TimingRow[]
  formatTime: (seconds: number) => string
  hasBreakdown: boolean
  missing: boolean
}) {
  const countFormat = numberFormat({})
  const data = useMemo(() => {
    const logRows = rows.map(row => ({ ...row, values: row.values.map(value => Math.log1p(value)) }))
    return violinData(logRows, { bounds: [0, Infinity], minSamples: MIN_VIOLIN_SAMPLES }).map(row =>
      row.median == null ? row : { ...row, boxMedian: Math.log1p(row.median) },
    )
  }, [rows])

  return (
    <figure className="space-y-3" aria-label={t`Conversion time violin plot`}>
      <div aria-hidden="true" style={{ height: Math.max(132, 42 * data.length + 36) }}>
        <BarChart
          aspectRatio="auto"
          barGap={0.45}
          className="h-full"
          data={data}
          margin={{ top: 8, right: 32, bottom: 28, left: 108 }}
          orientation="horizontal"
          xDataKey="label"
          yDomainTween={false}
        >
          <Grid horizontal={false} numTicksColumns={TICKS} vertical />
          <TimingViolin {...violinSeries} />
          <BarYAxis />
          <BarXAxis formatValue={value => formatTime(Math.expm1(value))} numTicks={TICKS} />
        </BarChart>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        <Trans>
          Time between steps on a logarithmic scale. Wider sections show more common durations. Groups with fewer than{' '}
          {MIN_VIOLIN_SAMPLES} durations appear as dots.
        </Trans>
      </figcaption>
      <table className="w-full text-left text-xs tabular-nums" aria-label={t`Conversion time summary`}>
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-1.5 font-medium">
              {hasBreakdown ? t`Group` : t`Transition`}
            </th>
            <th scope="col" className="py-1.5 pl-2 text-right font-medium">
              <Trans>Timed conversions</Trans>
            </th>
            <th scope="col" className="py-1.5 pl-2 text-right font-medium">
              <Trans>Median</Trans>
            </th>
            <th scope="col" className="py-1.5 pl-2 text-right font-medium">
              <Trans>P95</Trans>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.label} className="border-b border-border/50 last:border-0">
              <th scope="row" className="py-1.5 font-normal [overflow-wrap:anywhere]">
                {row.label}
              </th>
              <td className="py-1.5 pl-2 text-right">{countFormat.format(row.count)}</td>
              <td className="whitespace-nowrap py-1.5 pl-2 text-right">
                {row.median == null ? '–' : formatTime(row.median)}
              </td>
              <td className="whitespace-nowrap py-1.5 pl-2 text-right">
                {row.p95 === undefined ? '–' : formatTime(row.p95)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {missing && (
        <p className="text-xs text-muted-foreground">
          <Trans>Some conversion timing data is unavailable.</Trans>
        </p>
      )}
    </figure>
  )
}
