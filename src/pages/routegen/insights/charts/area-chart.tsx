import { useAtomValue } from 'jotai'
import { memo } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Area } from '@/components/charts/area'
import { AreaChart as VendoredAreaChart } from '@/components/charts/area-chart'
import { Band } from '@/components/charts/band'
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
// The fill under the line fades out as the band fades in: one wash on top of the other would hide the band. A
// transition goes by the style it arrives at, so the class is only needed while there is a band.
const WASH_FADES =
  'motion-safe:[&_[id^=area-gradient]_stop]:transition-[stop-opacity] motion-safe:[&_[id^=area-gradient]_stop]:duration-300'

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
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    compare: !!comparison,
    band: !!band,
    ...notes.room,
  })

  if (data.length === 0) return null

  // The band's faint fill is under 3:1 against the page, so high contrast outlines it.
  const outlined = contrast === 'high'
  const bandProps = {
    className: 'chart-band duration-300 motion-safe:animate-in motion-safe:fade-in',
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
          className={cn(className, band && WASH_FADES)}
          data={chartData}
          margin={margin}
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
