import { timestampMs } from '@bufbuild/protobuf/wkt'
import { use, useMemo } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartStable } from '@/components/charts/chart-context'
import { ChartAnnotationsContext } from './annotations-context'
import { PAD_ROW_KEY } from './common'
import type { DateLabelFormatters } from './date-labels'

const NO_NOTES = new Map<number, Annotation[]>()

// The starts of the buckets the chart this is called in draws, where its notes end, and the bucket a time is in. None
// outside an AnnotationsProvider.
export const useDrawnBuckets = (labels: DateLabelFormatters | null) => {
  const windowEnd = use(ChartAnnotationsContext)?.windowEnd
  const { data, xAccessor } = useChartStable()
  return useMemo(() => {
    const starts = windowEnd ? data.filter(row => !row[PAD_ROW_KEY]).map(xAccessor) : []
    const last = starts.at(-1)
    // A page keeps its last result on screen while the next one loads, so for a moment the notes can be another
    // window's, and one past the last bucket would land on it.
    const next = last && labels?.bucketEnd(last)
    return {
      starts,
      end: next && windowEnd && next < windowEnd ? next : windowEnd,
      bucketAt: (time: Date) => starts[lastStartAtOrBefore(starts, time.getTime())],
    }
  }, [windowEnd, data, xAccessor, labels])
}

// The notes on each bucket of the chart this is called in, keyed by the bucket's start.
export const useBucketNotes = (labels: DateLabelFormatters | null) => {
  const notes = use(ChartAnnotationsContext)?.notes
  const { starts, end } = useDrawnBuckets(labels)
  return useMemo(() => (notes && end ? bucketNotes(starts, end, notes) : NO_NOTES), [notes, starts, end])
}

// A note goes to the last bucket starting at or before its start_time, when that time is before
// end. A note earlier than the first bucket, or at or after end, goes nowhere. The keys are the buckets'
// starts in ms, and bucketStarts run oldest first; each list keeps start-time order. A burst note goes
// where its start is, however long it ran.
export function bucketNotes(bucketStarts: Date[], end: Date, notes: Annotation[]): Map<number, Annotation[]> {
  const endMs = end.getTime()
  const timed = notes.flatMap(note => (note.startTime ? [{ note, ms: timestampMs(note.startTime) }] : []))
  timed.sort((a, b) => a.ms - b.ms)

  const buckets = new Map<number, Annotation[]>()
  for (const { note, ms } of timed) {
    if (ms >= endMs) continue
    const i = lastStartAtOrBefore(bucketStarts, ms)
    if (i < 0) continue
    const start = bucketStarts[i].getTime()
    const bucket = buckets.get(start)
    if (bucket) bucket.push(note)
    else buckets.set(start, [note])
  }
  return buckets
}

// The index of the last start at or before ms, or -1 when every start is after it.
function lastStartAtOrBefore(starts: Date[], ms: number) {
  let lo = 0
  let hi = starts.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (starts[mid].getTime() <= ms) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
