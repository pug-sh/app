import { type MotionStyle, motion, useSpring } from 'motion/react'
import { createContext, use, useContext, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useChartConfig } from '@/components/charts/chart-config-context'
import {
  ChartProvider,
  type ChartStableContextValue,
  useChartHover,
  useChartPortalContainer,
  useChartStable,
} from '@/components/charts/chart-context'
import { ChartTooltip as VendoredTooltip } from '@/components/charts/tooltip'
import type { ChartTooltipProps } from '@/components/charts/tooltip/chart-tooltip'
import { DATE_TICKER_PILL_CLASS, DateTicker } from '@/components/charts/tooltip/date-ticker'
import { TooltipContent, TooltipHeader, type TooltipRow } from '@/components/charts/tooltip/tooltip-content'
import { XAxis as VendoredXAxis, type XAxisProps } from '@/components/charts/x-axis'
import { useNow } from '@/hooks/use-relative-time'
import { cn } from '@/lib/utils'
import { HoverNotes, hoverNoteLines, hoverTextRoom } from './annotation-note'
import { ChartAnnotationsContext } from './annotations-context'
import { useDraggedRange, useHoveredNote, usePickedRange, usePlacedNotes, usePlaceOf } from './chart-notes'
import { axisLabelWidth, labelWidth, pickAxisTicks } from './helpers'
import { formatWhen } from './note-text'

// Re-provides the context's dateLabels so buckets read in the reporting zone and by granularity. Not upstream's
// label props: the axis needs the context anyway, for its clamped xScale and tick rows.
export type DateLabelFormatters = {
  axis: (date: Date) => string
  tooltip: (date: Date) => string
  title: (date: Date) => string
  within: (date: Date, start: Date) => string
  // Where the bucket that starts then ends, or null when that can't be told.
  bucketEnd: (start: Date) => Date | null
}

const FormatDateLabelContext = createContext<DateLabelFormatters | null>(null)

export const DateLabelProvider = FormatDateLabelContext.Provider

// For a child drawn inside the chart, to name buckets as the chart's own hover does. Null outside a chart wrapper.
export const useDateLabels = () => useContext(FormatDateLabelContext)

const useDateLabelledContext = (surface: 'axis' | 'tooltip') => {
  const formatters = useDateLabels()
  const stable = useChartStable()

  return useMemo(() => {
    if (!formatters) return stable
    const format = formatters[surface]
    // Annotated rather than inferred: a spread stays assignable to the context type
    // even if upstream renames this field, which would silently drop the override
    // back to the browser-local labels. The annotation makes that rename a build error.
    // Mirrors the shell's own derivation, which maps the visible plot data
    // (context `data`) through `xAccessor`.
    const dateLabels: ChartStableContextValue['dateLabels'] = stable.data.map(d => format(stable.xAccessor(d)))
    return { ...stable, dateLabels }
  }, [stable, formatters, surface])
}

// Where in the plot the middle of something goes to be inside the chart, in px, with half its width.
const keepInside = (x: number, half: number, { innerWidth, margin }: ChartStableContextValue) =>
  Math.min(Math.max(x, half - margin.left), innerWidth + margin.right - half)

// The axis centres each label on its bucket, so the last one hung half a label past the plot and only a
// wide right margin kept it unclipped. Clamping where labels land keeps them inside the chart instead.
const keepLabelsInside = (chart: ChartStableContextValue) => {
  const { xScale, dateLabels } = chart
  const half = Math.max(0, ...dateLabels.map(axisLabelWidth)) / 2
  return Object.assign((date: Date) => keepInside(xScale(date), half, chart), xScale)
}

// What a range's pill says, and where in the plot its middle is, in px.
interface RangeLabel {
  text: string
  x: number
}

// The range a person is dragging across, or has dragged across or clicked and can act on.
const useRangeLabel = () => {
  const timeZone = use(ChartAnnotationsContext)?.timeZone
  const formatters = useDateLabels()
  const dragged = useDraggedRange()
  const [picked] = usePickedRange()
  const placeOf = usePlaceOf()
  const range = dragged ?? picked
  const start = range?.start
  const end = range?.end
  return useMemo((): RangeLabel | undefined => {
    if (!start || !end || !timeZone) return undefined
    const { isOne, left, right } = placeOf({ start, end })
    // One bucket keeps the name the hover had for it.
    const name = isOne && formatters?.tooltip(start)
    return { text: name || formatWhen({ start, end, ongoing: false }, timeZone), x: (left + right) / 2 }
  }, [start, end, timeZone, formatters, placeOf])
}

// Whether a range's pill covers some of an axis label, or comes as near as 8px. It has up to 16px on either side of
// its text.
const coversLabel = (range: RangeLabel, chart: ChartStableContextValue) => {
  const half = axisLabelWidth(range.text) / 2 + 16
  const middle = keepInside(range.x, half, chart)
  return (x: number, label: string) => Math.abs(x - middle) < half + axisLabelWidth(label) / 2 + 8
}

// The axis is handed only the rows that get a tick, and asked for all of them, so its own layout
// scorer never runs. The rest are holes rather than a shorter array: the axis skips a missing row,
// and indices stay aligned with the hover state it reads them against. A range's pill takes the place of the ticks it
// covers. The date pill gives way to it, so the hover fades out no others. The pill is ours, which upstream's axis can't
// see, so it is told to fade the labels the pill covers rather than tint them.
export function XAxis({ numTicks = 5, ...props }: Omit<XAxisProps, 'labels' | 'numTicks'> & { numTicks?: number }) {
  const labelled = useDateLabelledContext('axis')
  const hover = useChartHover()
  const range = useRangeLabel()
  const value = useMemo(() => {
    const xScale = keepLabelsInside(labelled)
    const { data, dateLabels, xAccessor } = labelled
    const xs = data.map(d => xScale(xAccessor(d)))
    const covered = range && coversLabel(range, labelled)
    const tickRows: typeof data = new Array(data.length)
    for (const index of pickAxisTicks(dateLabels, xs, numTicks)) {
      if (!covered?.(xs[index], dateLabels[index])) tickRows[index] = data[index]
    }
    return { ...labelled, xScale, data: tickRows }
  }, [labelled, numTicks, range])

  return (
    <ChartProvider value={{ ...value, ...hover, tooltipData: range ? null : hover.tooltipData }}>
      <VendoredXAxis hoverEffect="fade" {...props} numTicks={value.data.length} />
    </ChartProvider>
  )
}

// The shell files "XAxis" with its own axes by name, and minification mangles the function's.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
XAxis.displayName = 'XAxis'

// Upstream's date pill is sized for a roomy chart. Its 24px rows drive the scroll offsets (TICKER_ITEM_HEIGHT), so on a
// small one the type and padding shrink around them.
const PILL_SCALE_VAR = '--pill-scale'

// The two dimensions charts actually span here: 120px is the dashboard tile's
// min-h, 280px the insights page's h-70; 360/600 wide covers a tile at its
// narrowest up to a half-width one.
const HEIGHT_RANGE = [120, 280]
const WIDTH_RANGE = [360, 600]
// PILL_SCALING's vertical padding reaches 0 here, leaving the bare 24px row.
const MIN_PILL_SCALE = 0.75

const fit = (value: number, [min, max]: number[]) => Math.min(1, Math.max(0, (value - min) / (max - min)))

// Continuous, not stepped. Driven by whichever dimension is most cramped, so a
// wide-but-short chart shrinks on height alone.
export const pillScale = (width: number, height: number) => {
  const t = Math.min(fit(height, HEIGHT_RANGE), fit(width, WIDTH_RANGE))
  return Math.round((MIN_PILL_SCALE + t * (1 - MIN_PILL_SCALE)) * 100) / 100
}

// Merged over the pill surface's own padding and type. Not a `scale`, which would take the type under 12px.
const PILL_SCALING =
  'px-[calc(var(--pill-scale,1)*1rem)] py-[calc((var(--pill-scale,1)_-_0.75)*1rem)] [&_span]:text-[length:max(0.75rem,calc(var(--pill-scale,1)*0.875rem))]'

// Where a week is too long for a narrow chart, it takes the width of its longer day and breaks after the dash, which
// may hang into the padding, unless the box is wide enough for it anyway. One line is as high as upstream's heading,
// and two are only 4px higher, for which hoverNoteLines leaves the room.
const HoverTitle = ({ title, chartWidth }: { title: string; chartWidth: number }) => {
  // labelWidth goes by text-xs, and this is in text-sm.
  const fits = (labelWidth(title) * 14) / 12 <= hoverTextRoom(chartWidth)
  return (
    <TooltipHeader className="flex min-h-10.25 items-center py-1.5 leading-4">
      <span className={cn('min-w-full break-keep', !fits && '-mr-2.5 w-min')}>
        {title.replace(/(?<!–) /g, '\u00a0')}
      </span>
    </TooltipHeader>
  )
}

// What the box says of a bucket. A row can turn on what time it is.
type HoverRows = (point: Record<string, unknown>, now?: Date) => TooltipRow[]

// Goes with the clock while it is up, since the pointer can stay where it is.
function HoverBox({ point, rows }: { point: Record<string, unknown>; rows?: HoverRows }) {
  const now = useNow()
  const formatters = useDateLabels()
  const timeZone = use(ChartAnnotationsContext)?.timeZone
  const { xAccessor, width, height } = useChartStable()
  const { byBucket, during, muted } = usePlacedNotes()
  const start = xAccessor(point)
  const values = rows?.(point, new Date(now)) ?? []
  const notes = byBucket.get(start.getTime()) ?? []
  const ranges = during(start)
  const lines = hoverNoteLines(height, values.length)
  return (
    <>
      {formatters ? <HoverTitle title={formatters.title(start)} chartWidth={width} /> : null}
      <TooltipContent rows={values}>
        {formatters && timeZone && lines > 0 && notes.length + ranges.length > 0 ? (
          <HoverNotes
            during={ranges}
            notes={notes}
            muted={muted}
            formatTime={date => formatters.within(date, start)}
            timeZone={timeZone}
            lines={lines}
            chartWidth={width}
          />
        ) : null}
      </TooltipContent>
    </>
  )
}

// Draws the box's content itself because upstream titles it browser-local, a day off the bucket's in some zones. Both
// it and the crosshair give way to a note's card, whose chip has a line of its own or a frame: the crosshair beside that
// reads as a second one, and the box covers the chip on all but a tall chart. They give way to a range that is dragged
// across as well, and so does the date pill, since the range's goes in its place.
export function ChartTooltip({
  rows,
  showCrosshair,
  ...props
}: Omit<ChartTooltipProps, 'children' | 'className' | 'content' | 'dateLabels' | 'rows'> & { rows?: HoverRows }) {
  const [hoveredNote] = useHoveredNote()
  const range = useRangeLabel()
  const givesWay = hoveredNote !== undefined || range !== undefined
  const value = useDateLabelledContext('tooltip')
  const hover = useChartHover()
  const { containerRef, width, height } = value

  // Reuses the chart's own measurement instead of observing the container again.
  useEffect(() => {
    containerRef.current?.style.setProperty(PILL_SCALE_VAR, `${pillScale(width, height)}`)
  }, [containerRef, width, height])

  return (
    <ChartProvider value={{ ...value, ...hover }}>
      <VendoredTooltip
        {...props}
        className={givesWay ? 'invisible' : undefined}
        showCrosshair={givesWay ? false : showCrosshair}
        content={({ point }) => <HoverBox point={point} rows={rows} />}
        rows={rows}
        showDatePill={false}
      />
      {range ? <RangePill {...range} /> : <DatePill />}
    </ChartProvider>
  )
}

// Centres a box on a place in a chart that wide, in px, or as near to it as keeps the box clear of either edge.
export const centredAt = (left: number, width: number, clear = 0) => ({
  left,
  translate: `clamp(${clear - left}px, -50%, ${width - clear - left}px - 100%)`,
})

// On the date pill's surface, fitted to the chart as it is.
function RangePill({ text, x }: RangeLabel) {
  const { containerRef, margin, width } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  if (!container) return null

  return createPortal(
    <div
      className={cn(
        DATE_TICKER_PILL_CLASS,
        PILL_SCALING,
        'pointer-events-none absolute bottom-1 z-50 w-max max-w-full print:hidden',
      )}
      style={centredAt(margin.left + x, width)}
      data-range-pill
    >
      <span className="block truncate leading-6 font-medium tabular-nums">{text}</span>
    </div>,
    container,
  )
}

// Upstream's pill centres on the hovered bucket and never clamps, so at either end of the chart the tile
// clipped part of it. This forks its tracker to add the clamp.
function DatePill() {
  const { tooltipData } = useChartHover()
  const { dateLabels } = useChartStable()
  if (!tooltipData || dateLabels.length === 0) return null
  return <TrackedDatePill index={tooltipData.index} x={tooltipData.x} />
}

// Mounted per hover, as upstream does, so the spring starts at the pointer instead of sliding in.
function TrackedDatePill({ index, x }: { index: number; x: number }) {
  const { containerRef, dateLabels, margin, width } = useChartStable()
  const { tooltipSpring } = useChartConfig()
  const target = x + margin.left
  const discrete = dateLabels.length > 60
  const left = useSpring(target, tooltipSpring)
  if (!discrete) left.set(target)

  const container = containerRef.current
  if (!container) return null

  // Clamped in CSS so it follows the spring and the ticker's animated width frame by frame:
  // `translate` percentages resolve against the pill's own width.
  // Under the box, which reaches down to it where it has many lines, and would lose its last ones.
  return createPortal(
    <motion.div
      className="pointer-events-none absolute z-45"
      data-date-pill
      style={
        {
          '--pill-x': discrete ? target : left,
          left: 'calc(var(--pill-x) * 1px)',
          translate: `clamp(calc(var(--pill-x) * -1px), -50%, calc(${width}px - var(--pill-x) * 1px - 100%))`,
          bottom: 4,
        } as MotionStyle
      }
    >
      <DateTicker className={PILL_SCALING} currentIndex={index} labels={dateLabels} visible />
    </motion.div>,
    container,
  )
}
