import { memo, useCallback } from 'react'
import type { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ComposedChart } from '@/components/charts/composed-chart'
import { SeriesBar } from '@/components/charts/series-bar'
import type { SeriesColor } from '@/lib/event-colors'
import { formatValue } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { useChartMargin, useVendoredChartPrep } from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Upstream sizes a bar to its bucket, so a chart of a few buckets drew slabs: a lone one filled most of the plot.
const MAX_BAR_WIDTH = 56

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const BarChart = memo(function BarChart({
  data,
  seriesNames,
  seriesColors,
  granularity,
  timeZone,
  stacked = false,
  valueFormat,
  className = 'h-70 w-full',
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  granularity: Granularity
  timeZone: string
  stacked?: boolean
  valueFormat?: VisualizationOptions_YAxisFormat
  className?: string
}) {
  const { chartData, tooltipRows, dateLabelFormatters } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    valueFormat,
  )
  const formatTick = useCallback((value: number) => formatValue(value, valueFormat, 'short'), [valueFormat])
  const notes = useChartNotes(chartData, dateLabelFormatters, true)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, { bars: true, stacked, ...notes.room })

  if (data.length === 0) return null

  // aspectRatio="auto" so height comes from className, matching the other charts.
  return (
    <DateLabelProvider value={dateLabelFormatters}>
      <ChartNotesProvider value={notes}>
        <ComposedChart
          aspectRatio="auto"
          barGap={stacked ? 0 : 6}
          className={className}
          data={chartData}
          margin={margin}
          maxBarSize={MAX_BAR_WIDTH}
          stacked={stacked}
        >
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {seriesNames.map((_, si) => (
            <SeriesBar key={si} dataKey={`series${si}`} fill={seriesColors[si]?.line} radius={stacked ? 0 : 3} />
          ))}
          <AnnotationLayer />
          <DragRangeBar />
          <ChartTooltip rows={tooltipRows} showCrosshair={false} />
        </ComposedChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
