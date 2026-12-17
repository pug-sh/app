import { createContext, type ReactNode, use, useMemo, useState } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartStable } from '@/components/charts/chart-context'
import { bucketNotes, lastStartAtOrBefore, type PlacedNotes, placeNotes } from './annotation-buckets'
import { ChartAnnotationsContext } from './annotations-context'
import type { DateLabelFormatters } from './date-labels'
import { rangesInto } from './note-ranges'
import { PILL_HEIGHT, railHeight } from './rail-layout'

// The notes of the nearest AnnotationsProvider, as one of its charts draws them.
interface ChartNotes extends PlacedNotes {
  // The starts of the chart's buckets, the one a time is in, the notes that start in each, by its start in ms, and the
  // ranges that run into one from the last.
  starts: Date[]
  bucketAt: (time: Date) => Date
  byBucket: Map<number, Annotation[]>
  during: (bucket: Date) => Annotation[]
  // What they take of the chart's height, in px. The rail has its own whether or not there are any yet, so nothing
  // moves when they come but for ranges that overlap or cover the window.
  room: { rail: number; pill: number }
}

// What a chart outside a provider draws: the usage page and shared dashboard links have no notes.
const NO_NOTES: ChartNotes = {
  chips: [],
  bars: [],
  whole: [],
  lanes: 0,
  starts: [],
  bucketAt: time => time,
  byBucket: new Map(),
  during: () => [],
  room: { rail: 0, pill: 0 },
}

// Placed by time alone, since a chart's margins, and so its scales, depend on the room its notes take. rows are the
// chart's, without any that only pad it.
export const useChartNotes = (
  rows: Record<string, unknown>[],
  { bucketEnd }: DateLabelFormatters,
  wholeBuckets = false,
) => {
  const annotations = use(ChartAnnotationsContext)
  const notes = annotations?.notes
  const windowEnd = annotations?.range.to
  return useMemo(() => {
    if (!notes || !windowEnd) return NO_NOTES
    const now = new Date()
    const starts = rows.map(({ date }) => date as Date)
    const buckets = starts.map((start, i) => ({ start, end: starts[i + 1] ?? bucketEnd(start) ?? windowEnd }))
    const placed = placeNotes(notes, buckets, windowEnd, { now, wholeBuckets })
    const lastEnd = buckets.at(-1)?.end
    return {
      ...placed,
      starts,
      bucketAt: (time: Date) => starts[lastStartAtOrBefore(starts, time.getTime())],
      byBucket: bucketNotes(starts, lastEnd && lastEnd < windowEnd ? lastEnd : windowEnd, notes),
      during: (bucket: Date) => rangesInto(bucket, notes, now),
      room: { rail: railHeight(placed.lanes), pill: placed.whole.length > 0 ? PILL_HEIGHT : 0 },
    }
  }, [rows, bucketEnd, wholeBuckets, notes, windowEnd])
}

const ChartNotesContext = createContext(NO_NOTES)
const HoveredNoteContext = createContext<[string | undefined, (id?: string) => void]>([undefined, () => {}])

// Hands a chart's notes to what draws them, with the one pointed at in its rail.
export function ChartNotesProvider({ value, children }: { value: ChartNotes; children: ReactNode }) {
  const hovered = useState<string>()
  return (
    <ChartNotesContext value={value}>
      <HoveredNoteContext value={hovered}>{children}</HoveredNoteContext>
    </ChartNotesContext>
  )
}

export const usePlacedNotes = () => use(ChartNotesContext)

// The note pointed at in the rail, by id, whose card is open: the first range of a stack that has one.
export const useHoveredNote = () => use(HoveredNoteContext)

// The range pointed at, by its chip or bar in the rail or by its band in the plot. One that crosses another has no band
// to point at.
export const useHoveredRange = () => {
  const [hovered] = useHoveredNote()
  const { tooltipData } = useChartHover()
  const { xAccessor } = useChartStable()
  const { bars } = usePlacedNotes()
  if (hovered !== undefined) return bars.find(({ note }) => note.id === hovered)?.note.id
  if (!tooltipData) return undefined
  const bucket = xAccessor(tooltipData.point)
  return bars.find(({ crosses, start, end }) => !crosses && start <= bucket && bucket < end)?.note.id
}

// The ranges the chart this is called in draws, with where each starts and ends in its plot, in px.
export const useRangeSpans = () => {
  const { xScale, innerWidth, composedBarDataKeys } = useChartStable()
  const { bars, starts } = usePlacedNotes()
  return useMemo(() => {
    const inPlot = (time: Date) => Math.min(Math.max(xScale(time), 0), innerWidth)
    // A bar stands centred on its bucket's start, so one bucket gives way to the next halfway between their bars.
    const betweenBars = (edge: Date) => {
      const i = lastStartAtOrBefore(starts, edge.getTime())
      if (starts[i] < edge) return innerWidth
      return i === 0 ? 0 : (xScale(starts[i - 1]) + xScale(starts[i])) / 2
    }
    const x = composedBarDataKeys ? betweenBars : inPlot
    return bars.map(bar => ({ ...bar, left: x(bar.start), right: x(bar.end) }))
  }, [xScale, innerWidth, composedBarDataKeys, bars, starts])
}

export type RangeSpan = ReturnType<typeof useRangeSpans>[number]
