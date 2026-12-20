import { memo, useCallback } from 'react'
import type { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Line } from '@/components/charts/line'
import { LineChart as VendoredLineChart } from '@/components/charts/line-chart'
import type { SeriesColor } from '@/lib/event-colors'
import { formatValue } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { type ChartComparison, compareLineProps, SERIES_CURVE, useChartMargin, useVendoredChartPrep } from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const LineChart = memo(function LineChart({
  data,
  seriesNames,
  seriesColors,
  granularity,
  valueFormat,
  timeZone,
  comparison,
  className = 'h-70 w-full',
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  granularity: Granularity
  valueFormat?: VisualizationOptions_YAxisFormat
  timeZone: string
  comparison?: ChartComparison
  className?: string
}) {
  const { chartData, tooltipRows, dateLabelFormatters } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    valueFormat,
    comparison,
  )
  const formatTick = useCallback((value: number) => formatValue(value, valueFormat, 'short'), [valueFormat])
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, { compare: !!comparison, ...notes.room })

  if (data.length === 0) return null

  // aspectRatio="auto" so height comes from className, matching the other charts.
  return (
    <DateLabelProvider value={dateLabelFormatters}>
      <ChartNotesProvider value={notes}>
        <VendoredLineChart aspectRatio="auto" className={className} data={chartData} margin={margin}>
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {/* Line defaults fadeEdges on (Area defaults it off): a faded first/last
              bucket reads as uncertain data when those are real values. */}
          {seriesNames.map((_, si) => (
            <Line
              key={si}
              curve={SERIES_CURVE}
              dataKey={`series${si}`}
              fadeEdges={false}
              stroke={seriesColors[si]?.line}
            />
          ))}
          {/* Last, to match the row order in the prep. */}
          {comparison ? <Line {...compareLineProps(comparison.color.line)} /> : null}
          <AnnotationLayer />
          <DragRangeBar />
          <ChartTooltip rows={tooltipRows} />
        </VendoredLineChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
