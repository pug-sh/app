import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useLayoutEffect, useState } from 'react'
import {
  useChartHoverSelector,
  useChartHoverStore,
  useChartStable,
  useSettledYScale,
} from '@/components/charts/chart-context'
import { Line } from '@/components/charts/line'
import { SeriesHoverDim } from '@/components/charts/series-hover-dim'
import { accessModeAtom, themeStyleAtom } from '@/data/theme.atoms'
import { useNow } from '@/hooks/use-relative-time'
import type { SeriesColor } from '@/lib/event-colors'
import { TODAYS_LINE } from '@/theme/style'
import type { Goal } from '../analysis'
import type { OpenEnd } from '../still-counting'
import { SERIES_CURVE } from './common'
import { labelWidth, rootScale } from './helpers'

/** What the end of a chart needs said beside it, where the strip has no room for the words. */
export type EndCaption = 'counting' | 'incomplete'

// Of text-xs, at the browser's default font size.
const LINE_HEIGHT = 13
const SIDE_GAP = 5
const BOTTOM_GAP = 9
// Clear of the button for a new note, which reaches into the plot.
const TOP_GAP = 24
// How far around the plot a note's frame and marker can reach, and more.
const AROUND = 100
// Any smaller, and a row of dots reads as a paler line.
const LEAST_DOT = 1.2

const solidId = (id: string, series: number) => `${id}solid${series}`
const dotsId = (id: string, series: number) => `${id}dots${series}`
const clearId = (id: string) => `${id}clear`

/** What a chart knows of its last buckets. A line isn't dotted where all it has there is a point on its own. */
export type OpenChart = OpenEnd & { dotted: readonly boolean[] }

/** The paint of a series' own line. It stops at the last bucket that is over where the line goes on in dots. */
export const linePaint = (open: OpenChart | undefined, id: string, series: number, color: SeriesColor | undefined) =>
  open?.dotted[series] ? `url(#${solidId(id, series)})` : color?.line

/** The clip for the lines of notes, which stop above the words in the strip. */
export const clearOfWords = (open: OpenChart | undefined, id: string) => open && `url(#${clearId(id)})`

// The strip starts halfway between the last bucket that is over and the next.
const useStrip = ({ dates, from }: OpenEnd) => {
  const chart = useChartStable()
  const x = (index: number) => chart.xScale(dates[index]) ?? 0
  const solid = from > 0 ? x(from - 1) : 0
  return { ...chart, solid, left: from > 0 ? (solid + x(from)) / 2 : 0 }
}

// On one line, or on two where only those fit. On none where a word is wider than the strip.
const linesIn = (words: string, width: number) => {
  if (labelWidth(words) <= width) return [words]
  const parts = words.split(' ')
  const halves = parts.slice(1).map((_, i) => [parts.slice(0, i + 1).join(' '), parts.slice(i + 1).join(' ')])
  return halves.find(lines => lines.every(line => labelWidth(line) <= width)) ?? []
}

// What the words stand on: the axis, or the line under the lowest gap that is `room` high as far as `right`, where they
// end.
const useFloor = ({ dates, from }: OpenEnd, goals: readonly Goal[], room: number, right: number) => {
  const { data, lines, innerHeight, xScale } = useChartStable()
  const yScale = useSettledYScale()
  const beside = dates.slice(from).findIndex(date => (xScale(date) ?? 0) >= right)
  const end = beside < 0 ? dates.length : from + beside + 1
  const inStrip = lines.map(({ dataKey }) => {
    const at = data.map(row => (Number.isFinite(row[dataKey]) ? yScale(Number(row[dataKey])) : Number.NaN))
    // Halfway to the first bucket there, where it comes in, SERIES_CURVE has gone a quarter of the way or more.
    const entry = from > 0 ? [at[from - 1] + (at[from] - at[from - 1]) / 4] : []
    return [...entry, ...at.slice(from, end)].filter(Number.isFinite)
  })
  const fromBelow = [...inStrip, ...goals.map(({ value }) => [yScale(value)])].toSorted(
    (a, b) => Math.max(...b) - Math.max(...a),
  )
  let floor = innerHeight
  for (const ys of fromBelow) {
    if (Math.max(...ys) <= floor - room) break
    floor = Math.min(floor, ...ys)
  }
  return floor
}

/** The strip behind the buckets that can still rise. */
export function OpenShade({
  open,
  id,
  goals,
  onCaption,
}: {
  open: OpenEnd
  id: string
  goals: readonly Goal[]
  // Told what to say elsewhere, or undefined where the strip says it. Its identity has to be stable.
  onCaption?: (caption: EndCaption | undefined) => void
}) {
  const { innerWidth, innerHeight, left } = useStrip(open)
  const { contrast } = useAtomValue(accessModeAtom)
  const { line: lineWidth } = useAtomValue(themeStyleAtom)
  // A page can stay open past the end of the last one.
  const isCounting = open.endOf(open.dates.length - 1).getTime() > useNow()
  const width = innerWidth - left
  const words = linesIn(isCounting ? t`Still counting` : t`Incomplete`, width - 2 * SIDE_GAP)
  const height = LINE_HEIGHT * rootScale()
  const right = left + SIDE_GAP + Math.max(...words.map(labelWidth))
  const floor = useFloor(open, goals, BOTTOM_GAP + words.length * height, right)
  const firstLine = floor - BOTTOM_GAP - (words.length - 1) * height
  const lines = firstLine >= TOP_GAP ? words : []
  /* oxlint-disable lingui/no-unlocalized-strings -- an SVG path */
  const all = `M${-AROUND},${-AROUND} H${innerWidth + AROUND} V${innerHeight + AROUND} H${-AROUND} Z`
  // The words, with their gaps, down to what they stand on.
  const place = lines.length > 0 ? `M${left},${firstLine - height} H${right + SIDE_GAP} V${floor} H${left} Z` : ''
  /* oxlint-enable lingui/no-unlocalized-strings */

  let caption: EndCaption | undefined
  if (lines.length === 0) caption = isCounting ? 'counting' : 'incomplete'
  // Before the first paint, so that a line under the chart comes with it.
  useLayoutEffect(() => {
    onCaption?.(caption)
    return () => onCaption?.(undefined)
  }, [onCaption, caption])

  return (
    <g pointerEvents="none" data-open-end>
      <clipPath id={clearId(id)}>
        <path clipRule="evenodd" d={`${all} ${place}`} />
      </clipPath>
      <rect x={left} width={Math.max(width, 0)} height={innerHeight} className="fill-foreground/[0.045]" />
      {left > 0 ? (
        <line
          x1={left}
          x2={left}
          y2={innerHeight}
          strokeDasharray="2,3"
          strokeWidth={Math.min(1, lineWidth ?? 1)}
          className={contrast === 'high' ? 'stroke-foreground/70' : 'stroke-foreground/25'}
        />
      ) : null}
      {lines.map((line, i) => (
        <text key={line} x={left + SIDE_GAP} y={firstLine + i * height} className="fill-muted-foreground text-xs">
          {line}
        </text>
      ))}
    </g>
  )
}

// The shell goes by name: it draws a child with this one under the series, outside the reveal that wipes them in.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
OpenShade.displayName = 'Weekends'

// Whether a line has been at rest since this mounted. Only what is drawn after the lines can ask, since each says in a
// layout effect of its own that it moves.
const useArrived = (dataKey: string) => {
  const seriesY = useChartHoverStore()?.seriesY
  const [hasArrived, setHasArrived] = useState(false)
  useLayoutEffect(() => {
    if (hasArrived) return
    const look = () => {
      if (!seriesY?.get(dataKey)) setHasArrived(true)
    }
    look()
    // Later, since a line that sets off again on its way first says that it has stopped.
    return seriesY?.subscribe(() => queueMicrotask(look))
  }, [hasArrived, seriesY, dataKey])
  return hasArrived
}

// A line past the last bucket that is over, in dots, and the paints that part it in two there. New dates bring the dots
// while the line still moves from its old shape: it stays whole until it is in place.
function DottedEnd({
  open,
  id,
  series,
  color,
  width,
}: {
  open: OpenEnd
  id: string
  series: number
  color: SeriesColor | undefined
  width: number
}) {
  const { innerWidth, solid } = useStrip(open)
  const dataKey = `series${series}`
  const hasArrived = useArrived(dataKey)
  const cut = innerWidth > 0 ? solid / innerWidth : 0
  const across = { gradientUnits: 'userSpaceOnUse', x1: 0, x2: innerWidth, y1: 0, y2: 0 } as const
  return (
    <>
      <defs>
        <linearGradient id={solidId(id, series)} {...across}>
          <stop offset={cut} stopColor={color?.line} />
          <stop offset={cut} stopColor={color?.line} stopOpacity={hasArrived ? 0 : 1} />
        </linearGradient>
        <linearGradient id={dotsId(id, series)} {...across}>
          <stop offset={cut} stopColor={color?.line} stopOpacity={0} />
          <stop offset={cut} stopColor={color?.line} />
        </linearGradient>
      </defs>
      {hasArrived ? (
        <Line
          connectNulls={false}
          curve={SERIES_CURVE}
          dataKey={dataKey}
          fadeEdges={false}
          showHighlight={false}
          stroke={`url(#${dotsId(id, series)})`}
          strokeDasharray={`0.1,${2.5 * width}`}
          strokeWidth={width}
        />
      ) : null}
    </>
  )
}

/** The end of each line that can still rise, in dots. Goes after the lines. */
export function OpenDots({
  open,
  id,
  colors,
  dimOpacity,
}: {
  open: OpenChart
  id: string
  colors: readonly SeriesColor[]
  // How far the chart's own lines step back while it is pointed at.
  dimOpacity: number
}) {
  // One lights up around the pointer, as far as the buckets beside it.
  const isLit = useChartHoverSelector(({ tooltipData, selection }) =>
    selection?.active ? selection.endIndex >= open.from : (tooltipData?.index ?? -1) >= open.from - 1,
  )
  const { line } = useAtomValue(themeStyleAtom)
  // A dot reads lighter than a line of its width.
  const width = Math.max(LEAST_DOT, 1.2 * (line ?? TODAYS_LINE))
  return open.dotted.map((isDotted, series) =>
    isDotted ? (
      <SeriesHoverDim key={series} enabled={!isLit} dimOpacity={dimOpacity} seriesIndex={series}>
        <DottedEnd open={open} id={id} series={series} color={colors[series]} width={width} />
      </SeriesHoverDim>
    ) : null,
  )
}
