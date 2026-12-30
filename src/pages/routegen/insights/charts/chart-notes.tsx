import { useAtomValue, useSetAtom } from 'jotai'
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useState } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartStable } from '@/components/charts/chart-context'
import { localPoint } from '@/components/charts/local-point'
import { chartsWithoutNotesAtom, drawnNotesAtom, noteNumbersAtom } from '@/data/annotations.atoms'
import {
  type Bucket,
  bucketNotes,
  isSameSpan,
  lastStartAtOrBefore,
  type PlacedNotes,
  placeNotes,
} from './annotation-buckets'
import { ChartAnnotationsContext } from './annotations-context'
import type { DateLabelFormatters } from './date-labels'
import { rangesInto } from './note-ranges'
import { MARKER_ROW, PILL_HEIGHT, railHeight } from './rail-layout'

// The notes of the nearest AnnotationsProvider, as one of its charts draws them.
interface ChartNotes extends PlacedNotes {
  // The chart's buckets, their starts alone, the one a time is in, the notes that start in each, by its start in ms,
  // and the ranges that run into one from the last.
  buckets: Bucket[]
  starts: Date[]
  bucketAt: (time: Date) => Date
  byBucket: Map<number, Annotation[]>
  during: (bucket: Date) => Annotation[]
  // The ids of those written on a chart of other events.
  muted: ReadonlySet<string>
  // Whether each bucket is drawn as a whole, as a bar or a candle, and not as a point on a line.
  wholeBuckets: boolean
  // What they take of the chart's height, in px: the row of markers over the plot, the rail under it and the pill over
  // both. While notes are on the row and the rail have theirs whether or not there are any yet, so nothing moves when
  // they come but for ranges that overlap or cover the window.
  room: { row: number; rail: number; pill: number }
}

// What a chart outside a provider draws: the usage page and shared dashboard links have no notes.
const NO_NOTES: ChartNotes = {
  chips: [],
  bars: [],
  whole: [],
  lanes: 0,
  buckets: [],
  starts: [],
  bucketAt: time => time,
  byBucket: new Map(),
  during: () => [],
  muted: new Set(),
  wholeBuckets: false,
  room: { row: 0, rail: 0, pill: 0 },
}

// Placed by time alone, since a chart's margins, and so its scales, depend on the room its notes take. rows are the
// chart's, without any that only pad it.
export const useChartNotes = (
  rows: Record<string, unknown>[],
  { bucketEnd }: DateLabelFormatters,
  wholeBuckets = false,
) => {
  const annotations = use(ChartAnnotationsContext)
  const on = annotations?.prefs.on
  const notes = annotations?.notes
  const muted = annotations?.muted
  const windowEnd = annotations?.range.to

  const failed = annotations?.failed
  const countFailed = useSetAtom(chartsWithoutNotesAtom)
  useEffect(() => {
    if (!failed) return
    countFailed(count => count + 1)
    return () => countFailed(count => count - 1)
  }, [failed, countFailed])

  const placed = useMemo(() => {
    if (!notes || !muted || !windowEnd) return NO_NOTES
    const now = new Date()
    const starts = rows.map(({ date }) => date as Date)
    const buckets = starts.map((start, i) => ({ start, end: starts[i + 1] ?? bucketEnd(start) ?? windowEnd }))
    const places = placeNotes(notes, buckets, windowEnd, { now, wholeBuckets, muted })
    const lastEnd = buckets.at(-1)?.end
    return {
      ...places,
      buckets,
      starts,
      bucketAt: (time: Date) => starts[lastStartAtOrBefore(starts, time.getTime())],
      byBucket: bucketNotes(starts, lastEnd && lastEnd < windowEnd ? lastEnd : windowEnd, notes),
      during: (bucket: Date) => rangesInto(bucket, notes, now),
      muted,
      wholeBuckets,
      room: {
        row: on ? MARKER_ROW : 0,
        rail: on ? railHeight(places.lanes) : 0,
        pill: places.whole.length > 0 ? PILL_HEIGHT : 0,
      },
    }
  }, [rows, bucketEnd, wholeBuckets, on, notes, muted, windowEnd])

  const { chips, whole } = placed
  const setDrawn = useSetAtom(drawnNotesAtom)
  useEffect(() => {
    const drawn = [...chips.map(({ note }) => note), ...whole]
    if (drawn.length === 0) return
    setDrawn(charts => [...charts, drawn])
    return () => setDrawn(charts => charts.filter(chart => chart !== drawn))
  }, [chips, whole, setDrawn])

  return placed
}

// With one of several series clicked, that one too: its name and what it counts, since another answer can have it in
// another place, or not at all.
type PickedRange = Bucket & { series?: string }

const ChartNotesContext = createContext(NO_NOTES)
const HoveredNoteContext = createContext<[string | undefined, (id?: string) => void]>([undefined, () => {}])
const PickedRangeContext = createContext<[PickedRange | undefined, (range?: PickedRange) => void]>([
  undefined,
  () => {},
])

// Hands a chart's notes to what draws them, with the one pointed at in its rail and the buckets dragged across.
export function ChartNotesProvider({ value, children }: { value: ChartNotes; children: ReactNode }) {
  const hovered = useState<string>()
  const picked = useState<PickedRange>()
  const [range, setRange] = picked
  const isEdge = (side: 'start' | 'end') => value.buckets.some(each => each[side].getTime() === range?.[side].getTime())
  if (range && !(isEdge('start') && isEdge('end'))) setRange(undefined)
  return (
    <ChartNotesContext value={value}>
      <HoveredNoteContext value={hovered}>
        <PickedRangeContext value={picked}>{children}</PickedRangeContext>
      </HoveredNoteContext>
    </ChartNotesContext>
  )
}

export const usePlacedNotes = () => use(ChartNotesContext)

// Tells the numbers some notes have in the list the page prints, as "3", or "1, 3-5" for a stack of them.
export const useNoteNumbers = () => {
  const numbers = useAtomValue(noteNumbersAtom)
  return (notes: Annotation[]) => {
    const runs: { from: number; to: number }[] = []
    for (const number of notes.flatMap(({ id }) => numbers.get(id) ?? []).sort((a, b) => a - b)) {
      const run = runs.at(-1)
      if (run?.to === number - 1) run.to = number
      else runs.push({ from: number, to: number })
    }
    return runs.map(({ from, to }) => (from === to ? from : `${from}-${to}`)).join(', ')
  }
}

// The note pointed at in the rail, by id, whose card is open: the first range of a stack that has one.
export const useHoveredNote = () => use(HoveredNoteContext)

// The buckets a person dragged across, or the one clicked, from the first one's start to the last one's end, while the
// bar about them is open. It closes once the chart no longer draws them.
export const usePickedRange = () => use(PickedRangeContext)

// The bucket whose point or bar is nearest to the pointer, which is the one the chart's hover would be at.
export const useBucketAt = () => {
  const { xScale, margin } = useChartStable()
  const { buckets } = usePlacedNotes()
  return useCallback(
    (e: MouseEvent) => {
      const point = localPoint(e)
      if (!point) return undefined
      const time = xScale.invert(point.x - margin.left).getTime()
      const distance = ({ start }: Bucket) => Math.abs(start.getTime() - time)
      return buckets.reduce<Bucket | undefined>(
        (nearest, each) => (nearest && distance(nearest) <= distance(each) ? nearest : each),
        undefined,
      )
    },
    [xScale, margin.left, buckets],
  )
}

// How far a press has to go to be a drag, in px. A click can slip by less, on to the next of a long window's buckets.
const MIN_DRAG = 5

// The buckets a person is dragging across the chart this is called in, from the second one on. A chart outside a
// provider has nothing to do with them.
export const useDraggedRange = () => {
  const annotations = use(ChartAnnotationsContext)
  const { data, xAccessor } = useChartStable()
  const { selection } = useChartHover()
  const { buckets, starts } = usePlacedNotes()
  if (!annotations || !selection || selection.endX - selection.startX < MIN_DRAG) return undefined
  // By its time, since a drag that another query's rows come in under can be on one they don't have.
  const bucketOf = (index: number) => {
    const row = data.at(index)
    return row && buckets[Math.max(0, lastStartAtOrBefore(starts, xAccessor(row).getTime()))]
  }
  const first = bucketOf(selection.startIndex)
  const last = bucketOf(selection.endIndex)
  return first && last && first !== last ? { start: first.start, end: last.end } : undefined
}

// The range pointed at, by its chip or bar in the rail or by its band in the plot, if it has one there.
export const useHoveredRange = () => {
  const [hovered] = useHoveredNote()
  const { tooltipData } = useChartHover()
  const { xAccessor } = useChartStable()
  const { bars } = usePlacedNotes()
  if (hovered !== undefined) return bars.find(({ note }) => note.id === hovered)?.note.id
  if (!tooltipData) return undefined
  const bucket = xAccessor(tooltipData.point)
  return bars.find(({ hasBand, start, end }) => hasBand && start <= bucket && bucket < end)?.note.id
}

// Where in the plot of the chart this is called in what covers some of it starts or ends, in px.
const useEdgeX = () => {
  const { xScale, innerWidth } = useChartStable()
  const { starts, wholeBuckets } = usePlacedNotes()
  return useCallback(
    (edge: Date) => {
      if (!wholeBuckets) return Math.min(Math.max(xScale(edge), 0), innerWidth)
      // A bar stands centred on its bucket's start, so one bucket gives way to the next halfway between their bars.
      const i = lastStartAtOrBefore(starts, edge.getTime())
      if (starts[i] < edge) return innerWidth
      return i === 0 ? 0 : (xScale(starts[i - 1]) + xScale(starts[i])) / 2
    },
    [xScale, innerWidth, wholeBuckets, starts],
  )
}

// Where in the plot of the chart this is called in the buckets picked or dragged across are, in px, and whether they are
// only one. A line has a point for that one, and a bar chart its bar.
export const usePlaceOf = () => {
  const { buckets, wholeBuckets } = usePlacedNotes()
  const x = useEdgeX()
  return useCallback(
    (range: Bucket) => {
      const isOne = buckets.some(each => isSameSpan(each, range))
      const left = x(range.start)
      return { isOne, left, right: isOne && !wholeBuckets ? left : x(range.end) }
    },
    [wholeBuckets, buckets, x],
  )
}

// The ranges the chart this is called in draws, with where each starts and ends in its plot, in px.
export const useRangeSpans = () => {
  const { bars } = usePlacedNotes()
  const x = useEdgeX()
  return useMemo(() => bars.map(bar => ({ ...bar, left: x(bar.start), right: x(bar.end) })), [bars, x])
}

export type RangeSpan = ReturnType<typeof useRangeSpans>[number]
