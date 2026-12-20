import { useAtomValue } from 'jotai'
import { memo, useCallback } from 'react'
import type { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Area } from '@/components/charts/area'
import { AreaChart as VendoredAreaChart } from '@/components/charts/area-chart'
import { Line } from '@/components/charts/line'
import { resolvedThemeAtom } from '@/data/theme.atoms'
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

// Upstream's 0.4 wash reads calm on dark but loud on light.
const FILL_OPACITY = { light: 0.1, dark: 0.4 } as const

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
  const polarity = useAtomValue(resolvedThemeAtom)
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, { compare: !!comparison, ...notes.room })

  if (data.length === 0) return null

  // aspectRatio="auto" so height comes from className, matching the other charts.
  return (
    <DateLabelProvider value={dateLabelFormatters}>
      <ChartNotesProvider value={notes}>
        <VendoredAreaChart aspectRatio="auto" className={className} data={chartData} margin={margin}>
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {seriesNames.map((_, si) => (
            <Area
              key={si}
              curve={SERIES_CURVE}
              dataKey={`series${si}`}
              fill={seriesColors[si]?.line}
              fillOpacity={FILL_OPACITY[polarity]}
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
