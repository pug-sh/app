import { useAtomValue } from 'jotai'
import { memo, useMemo } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ComposedChart } from '@/components/charts/composed-chart'
import { themeStyleAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import { bucketShares, type Goal, SHARE_FORMAT } from '../analysis'
import type { OpenEnd } from '../still-counting'
import type { Trends } from '../trend'
import type { ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { type ChartHover, quietWidth, shareDomain, useChartMargin, useVendoredChartPrep } from './common'
import { ChartTooltip, type DateLabelFormatters, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { GOAL_KEYS, GoalLines } from './goal-lines'
import { SeriesBar } from './series-bar'
import { TrendLines } from './trend-lines'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Upstream sizes a bar to its bucket, so a chart of a few buckets drew slabs: a lone one filled most of the plot.
export const MAX_BAR_WIDTH = 56

const SHARE_DOMAINS = { left: shareDomain }

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const BarChart = memo(function BarChart({
  data: points,
  seriesNames,
  seriesColors,
  seriesParts,
  granularity,
  timeZone,
  stacked = false,
  percentStack = false,
  valueFormat: pointFormat,
  goals = [],
  trends,
  end,
  hover,
  dateLabels,
  className = 'h-70 w-full',
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  // What each series counts, for the links to it.
  seriesParts?: readonly ChartPart[]
  granularity: Granularity
  timeZone: string
  stacked?: boolean
  // Draws each value as its share of its bucket. Only a stack takes it.
  percentStack?: boolean
  valueFormat?: ValueFormat
  goals?: readonly Goal[]
  trends?: Trends
  // The buckets that can still rise, whose bars are paler.
  end?: OpenEnd
  hover?: ChartHover
  // In place of what the granularity calls a bucket.
  dateLabels?: Partial<DateLabelFormatters>
  className?: string
}) {
  const shares = stacked && percentStack
  const data = useMemo(() => (shares ? bucketShares(points) : points), [shares, points])
  const valueFormat = shares ? SHARE_FORMAT : pointFormat
  const { chartData, tooltipRows, formatTick, dateLabelFormatters, hasGoalKeys, open } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    // A percent stack's axis goes by its bars alone, whatever its goals.
    { valueFormat, goals: shares ? [] : goals, trends, end, hover },
  )
  const labels = useMemo(() => ({ ...dateLabelFormatters, ...dateLabels }), [dateLabelFormatters, dateLabels])
  const style = useAtomValue(themeStyleAtom)
  const notes = useChartNotes(chartData, labels, true)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    bars: true,
    goals: hasGoalKeys,
    stacked,
    shares,
    ...notes.room,
  })

  if (data.length === 0) return null

  // aspectRatio="auto" so height comes from className, matching the other charts.
  return (
    <DateLabelProvider value={labels}>
      <ChartNotesProvider value={notes}>
        <ComposedChart
          aspectRatio="auto"
          className={className}
          data={chartData}
          margin={margin}
          maxBarSize={MAX_BAR_WIDTH}
          stacked={stacked}
          yDomains={shares ? SHARE_DOMAINS : undefined}
        >
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {seriesNames.map((_, si) => (
            <SeriesBar
              key={si}
              dataKey={`series${si}`}
              fill={seriesColors[si]?.line}
              openFrom={open?.from}
              radius={stacked ? 0 : 3}
            />
          ))}
          {trends?.some(Boolean) ? (
            <TrendLines
              trends={trends}
              colors={seriesColors}
              strokeWidth={quietWidth(style.line)}
              halo
              {...GOAL_KEYS}
            />
          ) : null}
          {goals.length > 0 ? <GoalLines goals={goals} valueFormat={valueFormat} {...GOAL_KEYS} /> : null}
          <AnnotationLayer />
          <DragRangeBar names={seriesNames} colors={seriesColors} parts={seriesParts} />
          {/* Upstream puts a dot at its series' own number, which in a stack isn't where its piece of the bar ends. */}
          <ChartTooltip rows={tooltipRows} showCrosshair={false} showDots={!stacked} />
        </ComposedChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
