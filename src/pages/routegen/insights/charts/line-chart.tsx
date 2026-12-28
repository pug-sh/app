import { useAtomValue } from 'jotai'
import { memo } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Line } from '@/components/charts/line'
import { LineChart as VendoredLineChart } from '@/components/charts/line-chart'
import { themeStyleAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import type { Goal } from '../analysis'
import type { Trends } from '../trend'
import { type ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import {
  type ChartComparison,
  compareLineProps,
  quietWidth,
  SERIES_CURVE,
  useChartMargin,
  useVendoredChartPrep,
} from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { GOAL_KEYS, GoalLines } from './goal-lines'
import { TrendLines } from './trend-lines'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const LineChart = memo(function LineChart({
  data,
  seriesNames,
  seriesColors,
  seriesParts,
  granularity,
  valueFormat,
  timeZone,
  comparison,
  goals = [],
  trends,
  className = 'h-70 w-full',
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  // What each series counts, for the links to it.
  seriesParts?: readonly ChartPart[]
  granularity: Granularity
  valueFormat?: ValueFormat
  timeZone: string
  comparison?: ChartComparison
  goals?: readonly Goal[]
  trends?: Trends
  className?: string
}) {
  const { chartData, tooltipRows, formatTick, dateLabelFormatters, hasGoalKeys } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    { valueFormat, comparison, goals, trends },
  )
  const style = useAtomValue(themeStyleAtom)
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    compare: !!comparison,
    goals: hasGoalKeys,
    ...notes.room,
  })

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
          {goals.length > 0 ? <GoalLines goals={goals} valueFormat={valueFormat} {...GOAL_KEYS} /> : null}
          {/* Line defaults fadeEdges on (Area defaults it off): a faded first/last
              bucket reads as uncertain data when those are real values. A formula
              with no value in a bucket leaves a gap there. */}
          {seriesNames.map((_, si) => (
            <Line
              key={si}
              curve={SERIES_CURVE}
              connectNulls={false}
              dataKey={`series${si}`}
              fadeEdges={false}
              stroke={seriesColors[si]?.line}
              strokeWidth={style.line ?? undefined}
            />
          ))}
          {trends?.some(Boolean) ? (
            <TrendLines trends={trends} colors={seriesColors} strokeWidth={quietWidth(style.line)} {...GOAL_KEYS} />
          ) : null}
          {/* Last, to match the row order in the prep. */}
          {comparison ? <Line {...compareLineProps(comparison.color.line, style.line)} /> : null}
          <AnnotationLayer />
          <DragRangeBar names={seriesNames} colors={seriesColors} parts={seriesParts} />
          <ChartTooltip rows={tooltipRows} />
        </VendoredLineChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
