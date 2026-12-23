import { useAtomValue } from 'jotai'
import { memo, useEffect, useState } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Area } from '@/components/charts/area'
import { AreaChart as VendoredAreaChart } from '@/components/charts/area-chart'
import { Band } from '@/components/charts/band'
import { DEFAULT_Y_DOMAIN_TWEEN_MS } from '@/components/charts/chart-phase'
import { Line } from '@/components/charts/line'
import { accessModeAtom, resolvedThemeAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { type ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import {
  BAND_FLAT_KEY,
  BAND_HIGH_KEY,
  BAND_LOW_KEY,
  type ChartBand,
  type ChartComparison,
  compareLineProps,
  SERIES_CURVE,
  useChartMargin,
  useVendoredChartPrep,
} from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Upstream's 0.4 wash reads calm on dark but loud on light.
const FILL_OPACITY = { light: 0.1, dark: 0.4 } as const

const BAND_OPACITY = { light: 0.15, dark: 0.24 } as const
// The fill under the line goes while there is a band, which it would hide. It comes back late, or it would flash
// between a line's answer and its band's.
const LATE_WASH = '[&_[fill*=area-gradient]]:animate-[wash-in_300ms_300ms_backwards]'

// The vendored line waits this long for the axis's tween, then glides for as long again. A band doesn't wait, so at the
// default the two parted for half a second.
const BAND_TWEEN_MS = 200

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const AreaChart = memo(function AreaChart({
  data,
  seriesNames,
  seriesColors,
  granularity,
  valueFormat,
  timeZone,
  comparison,
  band,
  takesBand = false,
  className = 'h-70 w-full',
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  granularity: Granularity
  valueFormat?: ValueFormat
  timeZone: string
  comparison?: ChartComparison
  band?: ChartBand
  // Set where a band can come. Keep it for the chart's life: changed as the line glides, it stops the line there.
  takesBand?: boolean
  className?: string
}) {
  const { chartData, tooltipRows, formatTick, dateLabelFormatters } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    valueFormat,
    comparison,
    band,
  )
  const polarity = useAtomValue(resolvedThemeAtom)
  const { contrast } = useAtomValue(accessModeAtom)
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const tweenMs = takesBand ? BAND_TWEEN_MS : DEFAULT_Y_DOMAIN_TWEEN_MS
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    compare: !!comparison,
    band: !!band,
    tweenMs,
    ...notes.room,
  })
  // Under a line on its way in, the axis lands at once, and the band with it. Under one at rest, all three glide.
  const [atRest, setAtRest] = useState<ChartPoint[]>()
  useEffect(() => {
    if (!takesBand) return
    const id = setTimeout(() => setAtRest(data), 2 * BAND_TWEEN_MS)
    return () => clearTimeout(id)
  }, [takesBand, data])

  if (data.length === 0) return null

  // The band's faint fill is under 3:1 against the page, so high contrast outlines it.
  const outlined = contrast === 'high'
  const bandProps = {
    className: 'chart-band',
    curve: SERIES_CURVE,
    fill: seriesColors[0]?.line,
    showInTooltip: false,
    strokeOpacity: 0.6,
  }

  // aspectRatio="auto" so height comes from className, matching the other charts.
  return (
    <DateLabelProvider value={dateLabelFormatters}>
      <ChartNotesProvider value={notes}>
        <VendoredAreaChart
          aspectRatio="auto"
          className={cn(className, takesBand && LATE_WASH)}
          data={chartData}
          margin={margin}
          yDomainTween={!takesBand || atRest === data}
          yDomainTweenDuration={tweenMs}
        >
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {band ? (
            <Band
              {...bandProps}
              fillOpacity={BAND_OPACITY[polarity]}
              lowerKey={BAND_LOW_KEY}
              lowerStroke={outlined ? undefined : false}
              upperKey={BAND_HIGH_KEY}
              upperStroke={outlined ? undefined : false}
            />
          ) : null}
          {/* A fill has no height where only one value is usual, so a line stands in for it there. */}
          {band && !outlined ? (
            <Band
              {...bandProps}
              fillOpacity={0}
              lowerKey={BAND_FLAT_KEY}
              lowerStroke={false}
              upperKey={BAND_FLAT_KEY}
            />
          ) : null}
          {/* A formula with no value in a bucket leaves a gap there. */}
          {seriesNames.map((_, si) => (
            <Area
              key={si}
              connectNulls={false}
              curve={SERIES_CURVE}
              dataKey={`series${si}`}
              fill={seriesColors[si]?.line}
              fillOpacity={band ? 0 : FILL_OPACITY[polarity]}
              stroke={seriesColors[si]?.line}
            />
          ))}
          {/* Last, to match the row order in the prep. */}
          {comparison ? <Line {...compareLineProps(comparison.color.line)} /> : null}
          <AnnotationLayer />
          <DragRangeBar />
          <ChartTooltip rows={tooltipRows} />
        </VendoredAreaChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
