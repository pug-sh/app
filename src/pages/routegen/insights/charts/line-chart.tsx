import { useAtomValue } from 'jotai'
import { memo, useId } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Line } from '@/components/charts/line'
import { LineChart as VendoredLineChart } from '@/components/charts/line-chart'
import { themeStyleAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import type { Goal } from '../analysis'
import type { Counted, OpenEnd } from '../still-counting'
import type { Trends } from '../trend'
import { type ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import {
  type ChartBand,
  type ChartComparison,
  type ChartHover,
  compareLineProps,
  quietWidth,
  SERIES_CURVE,
  useChartMargin,
  useVendoredChartPrep,
} from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { GOAL_KEYS, GoalLines } from './goal-lines'
import { clearOfWords, type EndCaption, linePaint, OpenDots, OpenShade } from './still-counting'
import { TrendLines } from './trend-lines'
import type { ChartPoint } from './types'
import { useUsualBand } from './usual-band'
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
  band,
  goals = [],
  trends,
  counted,
  end,
  hover,
  onEndCaption,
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
  band?: ChartBand
  goals?: readonly Goal[]
  trends?: Trends
  counted?: Counted
  // In place of `counted`, where a bucket can still rise after it is over.
  end?: OpenEnd
  hover?: ChartHover
  onEndCaption?: (caption: EndCaption | undefined) => void
  className?: string
}) {
  const { chartData, tooltipRows, formatTick, dateLabelFormatters, hasGoalKeys, open } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    { valueFormat, comparison, band, goals, trends, counted, end, hover },
  )
  const style = useAtomValue(themeStyleAtom)
  const paint = useId()
  const usual = useUsualBand(band, seriesColors[0]?.line)
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    compare: !!comparison,
    band: !!band,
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
          {open ? <OpenShade open={open} id={paint} goals={goals} onCaption={onEndCaption} /> : null}
          {usual}
          {/* Behind what comes after it. */}
          <AnnotationBands clip={clearOfWords(open, paint)} />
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
              stroke={linePaint(open, paint, si, seriesColors[si])}
              strokeWidth={style.line ?? undefined}
            />
          ))}
          {open ? <OpenDots open={open} id={paint} colors={seriesColors} dimOpacity={0.3} /> : null}
          {trends?.some(Boolean) ? (
            <TrendLines trends={trends} colors={seriesColors} strokeWidth={quietWidth(style.line)} {...GOAL_KEYS} />
          ) : null}
          {/* Last, to match the row order in the prep. */}
          {comparison ? <Line {...compareLineProps(comparison.color.line, style.line)} /> : null}
          <AnnotationLayer clip={clearOfWords(open, paint)} />
          <DragRangeBar names={seriesNames} colors={seriesColors} parts={seriesParts} />
          <ChartTooltip rows={tooltipRows} />
        </VendoredLineChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
