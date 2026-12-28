import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import {
  AggregationType,
  type HowOftenResult,
  type InsightQuerySpec,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { Bar } from '@/components/charts/bar'
import { BarChart } from '@/components/charts/bar-chart'
import { BarXAxis } from '@/components/charts/bar-x-axis'
import { ParentSize } from '@/components/charts/chart-parent-size'
import { ChartTooltip } from '@/components/charts/tooltip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, formatShare } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { type HowOftenBar, howOften } from '../how-often'
import { formatValue, type ValueFormat } from '../value-format'
import { CardRows } from './card-rows'
import { useChartMargin } from './common'
import { Figures } from './figures'
import { AXIS_LABEL_MIN_GAP_PX, axisLabelWidth } from './helpers'
import { Grid, YAxis } from './y-axis'

const MAX_BAR_WIDTH = 120
// Of a bar and the gap beside it, how much is gap.
const MIN_GAP = 0.2

const PEOPLE = 'series0'

const formatPeople = (people: number) => formatValue(people, undefined, 'short')

// Upstream leaves out labels at a constant stride, which it works out from how many there may be. This is the most that
// leave room between those it draws.
const countLabels = (bars: HowOftenBar[], step: number) => {
  const widths = bars.map(({ label }) => axisLabelWidth(label))
  for (let count = bars.length; count > 1; count--) {
    const stride = Math.ceil(bars.length / count)
    const drawn = widths.filter((_, i) => i % stride === 0)
    const room = stride * step - AXIS_LABEL_MIN_GAP_PX
    if (drawn.slice(1).every((width, i) => (drawn[i] + width) / 2 <= room)) return count
  }
  return 1
}

const Bars = ({ bars, width, color }: { bars: HowOftenBar[]; width: number; color: string }) => {
  const data = useMemo(() => bars.map(({ label, people }) => ({ name: label, [PEOPLE]: people })), [bars])
  const margin = useChartMargin(data, 1, formatPeople, { bars: true, atOnce: true })
  const plot = width - margin.left - margin.right
  // Upstream sizes a bar to its share of the plot, so a chart of one or two drew slabs.
  const gap = Math.max(MIN_GAP, (plot - MAX_BAR_WIDTH * bars.length) / (plot + MAX_BAR_WIDTH))

  return (
    <BarChart aspectRatio="auto" barGap={gap} className="h-full" data={data} margin={margin}>
      <Grid whole />
      <BarXAxis
        maxLabels={countLabels(bars, plot / (bars.length + gap))}
        // Keeps every label where it is under a hover: upstream fades them out for a pill, and there is none.
        tickerHalfWidth={-20}
      />
      <YAxis whole formatValue={formatPeople} />
      <Bar dataKey={PEOPLE} fill={color} lineCap={3} />
      <ChartTooltip
        content={({ index }) => {
          const bar = bars[index]
          return bar ? <CardRows title={bar.title} rows={numbersOf(bar)} /> : null
        }}
        showDatePill={false}
        showDots={false}
      />
    </BarChart>
  )
}

const numbersOf = ({ people, share }: HowOftenBar) => [
  { label: t({ context: 'how many', message: 'People' }), value: formatCount(people) },
  { label: t({ context: 'a part of the whole', message: 'Share' }), value: formatShare(share) },
]

// `spec` is the one the answer was asked with.
export const HowOftenChart = ({
  result,
  spec,
  valueFormat,
  compact = false,
}: {
  result: HowOftenResult
  spec: InsightQuerySpec
  valueFormat?: ValueFormat
  compact?: boolean
}) => {
  // The colours below are the active theme's.
  useAtomValue(themeRevisionAtom)
  const [counted] = spec.events
  const summed = counted?.aggregation === AggregationType.SUM
  const property = counted?.aggregationProperty
  const { bars, figures } = useMemo(
    () => howOften(result, { summed, format: valueFormat }),
    [result, summed, valueFormat],
  )
  const name = counted?.event?.kind ?? ''
  const color = getSeriesColor(name)

  return (
    <div className={cn('flex flex-col', compact ? 'h-full min-h-0 gap-3' : 'gap-4')}>
      <Figures figures={figures} name={name} dot={color.dot} compact={compact} wraps />
      <div className={compact ? 'min-h-0 flex-1' : 'h-72'}>
        <ParentSize>
          {({ width }) => (width > 0 ? <Bars bars={bars} width={width} color={color.line} /> : null)}
        </ParentSize>
      </div>
      <p className="-mt-3 truncate text-center text-xs text-muted-foreground">
        {summed ? (
          <Trans>
            sum of <span translate="no">{property}</span> in this period
          </Trans>
        ) : (
          <Trans>times in this period</Trans>
        )}
      </p>
      <table className="sr-only">
        <thead>
          <tr>
            <th scope="col">{summed ? <span translate="no">{property}</span> : <Trans>Times</Trans>}</th>
            {bars.length > 0 ? numbersOf(bars[0]).map(({ label }) => <th key={label}>{label}</th>) : null}
          </tr>
        </thead>
        <tbody>
          {bars.map(bar => (
            <tr key={bar.label}>
              <th scope="row">{bar.title}</th>
              {numbersOf(bar).map(({ label, value }) => (
                <td key={label}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
