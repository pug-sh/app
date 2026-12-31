import { useAtomValue } from 'jotai'
import { memo, type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Area } from '@/components/charts/area'
import { AreaChart as VendoredAreaChart } from '@/components/charts/area-chart'
import { Band } from '@/components/charts/band'
import { ChartStableContextProvider, useChartStable, useSettledYScale } from '@/components/charts/chart-context'
import { DEFAULT_Y_DOMAIN_TWEEN_MS } from '@/components/charts/chart-phase'
import { Line } from '@/components/charts/line'
import { accessModeAtom, resolvedThemeAtom, themeStyleAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import { cn } from '@/lib/utils'
import type { Goal } from '../analysis'
import type { Counted } from '../still-counting'
import type { Trends } from '../trend'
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
  quietWidth,
  SERIES_CURVE,
  useChartMargin,
  useVendoredChartPrep,
} from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { GOAL_KEYS, GoalLines } from './goal-lines'
import { type EndCaption, linePaint, OpenDots, OpenShade } from './still-counting'
import { TrendLines } from './trend-lines'
import type { ChartPoint } from './types'
import { Grid, YAxis } from './y-axis'

// Upstream's 0.4 wash reads calm on dark but loud on light.
const FILL_OPACITY = { light: 0.1, dark: 0.4 } as const

const BAND_OPACITY = { light: 0.15, dark: 0.24 } as const
// The fill under the line goes while there is a band, which it would hide. It comes back late, or it would flash
// between a line's answer and its band's. A tile that expects a band holds it back until then.
const LATE_WASH = '[&_[fill*=area-gradient]]:animate-[wash-in_300ms_300ms_backwards]'
export const NO_WASH = '[&_[fill*=area-gradient]]:hidden'

// The vendored line waits this long for the axis's tween, then glides for as long again. At the default it reached its
// band a second late.
const BAND_TWEEN_MS = 200

// Draws the bands in it where they end up from their first frame: on the scale the axis is on its way to, and with no
// tween of their own. A new width alone, as when the sidebar folds, glides the line, and them in step with it.
function StillBands({ children }: { children: ReactNode }) {
  const chart = useChartStable()
  const yScale = useSettledYScale()
  const { data, innerWidth } = chart
  const [last, setLast] = useState({ data, innerWidth, resized: false })
  if (last.data !== data || last.innerWidth !== innerWidth) {
    setLast({ data, innerWidth, resized: last.data === data })
  }
  const yDomainTweenDuration = last.resized ? chart.yDomainTweenDuration : 0
  const still = useMemo(
    () => ({ ...chart, yScale, yScales: {}, yDomainTweenDuration }),
    [chart, yScale, yDomainTweenDuration],
  )
  return <ChartStableContextProvider value={still}>{children}</ChartStableContextProvider>
}

// The shell goes by name: it draws a child with this one under the series, outside the reveal that wipes them in.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
StillBands.displayName = 'Weekends'

// Wraps the vendored chart (src/components/charts); never edit that directory.
// Series colors, tooltip rows and date labels are ours to inject; the chart
// supplies the rest.
export const AreaChart = memo(function AreaChart({
  data,
  seriesNames,
  seriesColors,
  seriesParts,
  granularity,
  valueFormat,
  timeZone,
  comparison,
  band,
  takesBand = false,
  goals = [],
  trends,
  counted,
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
  // Set where a band can come. Keep it for the chart's life: changed as the line glides, it stops the line there.
  takesBand?: boolean
  goals?: readonly Goal[]
  trends?: Trends
  counted?: Counted
  onEndCaption?: (caption: EndCaption | undefined) => void
  className?: string
}) {
  const { chartData, tooltipRows, formatTick, dateLabelFormatters, hasGoalKeys, open } = useVendoredChartPrep(
    data,
    seriesNames,
    seriesColors,
    granularity,
    timeZone,
    { valueFormat, comparison, band, goals, trends, counted },
  )
  const polarity = useAtomValue(resolvedThemeAtom)
  const { contrast } = useAtomValue(accessModeAtom)
  const style = useAtomValue(themeStyleAtom)
  const paint = useId()
  const notes = useChartNotes(chartData, dateLabelFormatters)
  const margin = useChartMargin(chartData, seriesNames.length, formatTick, {
    compare: !!comparison,
    band: !!band,
    goals: hasGoalKeys,
    atOnce: takesBand,
    ...notes.room,
  })
  // The axis lands at once under a line on its way in, and glides with one at rest, as when its band comes late.
  const [atRest, setAtRest] = useState<ChartPoint[]>()
  useEffect(() => {
    if (!takesBand) return
    const id = setTimeout(() => setAtRest(data), 2 * BAND_TWEEN_MS)
    return () => clearTimeout(id)
  }, [takesBand, data])

  if (data.length === 0) return null

  // A theme's own strength is for a line alone: several strong fills over each other mix into grey.
  const wash = (seriesNames.length === 1 && style.area) || FILL_OPACITY[polarity]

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
          yDomainTweenDuration={takesBand ? BAND_TWEEN_MS : DEFAULT_Y_DOMAIN_TWEEN_MS}
        >
          <Grid />
          <XAxis />
          {/* Its old labels fade out, and a column that narrows under them cuts them. A new key drops them instead. */}
          <YAxis key={takesBand ? margin.left : undefined} formatValue={formatTick} />
          {open ? (
            <OpenShade open={open} id={paint} colors={seriesColors} goals={goals} onCaption={onEndCaption} />
          ) : null}
          {band ? (
            <StillBands>
              <Band
                {...bandProps}
                fillOpacity={BAND_OPACITY[polarity]}
                lowerKey={BAND_LOW_KEY}
                lowerStroke={outlined ? undefined : false}
                upperKey={BAND_HIGH_KEY}
                upperStroke={outlined ? undefined : false}
              />
              {/* A fill has no height where only one value is usual, so a line stands in for it there. */}
              {!outlined && (
                <Band
                  {...bandProps}
                  fillOpacity={0}
                  lowerKey={BAND_FLAT_KEY}
                  lowerStroke={false}
                  upperKey={BAND_FLAT_KEY}
                />
              )}
            </StillBands>
          ) : null}
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {goals.length > 0 ? <GoalLines goals={goals} valueFormat={valueFormat} {...GOAL_KEYS} /> : null}
          {/* A formula with no value in a bucket leaves a gap there. */}
          {seriesNames.map((_, si) => (
            <Area
              key={si}
              connectNulls={false}
              curve={SERIES_CURVE}
              dataKey={`series${si}`}
              fill={seriesColors[si]?.line}
              fillOpacity={band ? 0 : wash}
              stroke={linePaint(open, paint, si, seriesColors[si])}
              strokeWidth={style.line ?? undefined}
            />
          ))}
          {open ? <OpenDots open={open} id={paint} colors={seriesColors} dimOpacity={0.6} /> : null}
          {trends?.some(Boolean) ? (
            <TrendLines trends={trends} colors={seriesColors} strokeWidth={quietWidth(style.line)} {...GOAL_KEYS} />
          ) : null}
          {/* Last, to match the row order in the prep. */}
          {comparison ? <Line {...compareLineProps(comparison.color.line, style.line)} /> : null}
          <AnnotationLayer />
          <DragRangeBar names={seriesNames} colors={seriesColors} parts={seriesParts} />
          <ChartTooltip rows={tooltipRows} />
        </VendoredAreaChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
})
