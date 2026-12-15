import { timestampMs } from '@bufbuild/protobuf/wkt'
import { use, useMemo } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartStable } from '@/components/charts/chart-context'
import { ChartAnnotationsContext } from './annotations-context'
import { PAD_ROW_KEY } from './common'

const NO_NOTES = new Map<number, Annotation[]>()

// The notes on each bucket of the chart this is called in, keyed by the bucket's start.
export const useBucketNotes = () => {
  const annotations = use(ChartAnnotationsContext)
  const { data, xAccessor } = useChartStable()
  return useMemo(() => {
    if (!annotations) return NO_NOTES
    const starts = data.filter(row => !row[PAD_ROW_KEY]).map(xAccessor)
    return bucketNotes(starts, annotations.windowEnd, annotations.notes)
  }, [annotations, data, xAccessor])
}

// A note goes to the last bucket starting at or before its start_time, when that time is before
// windowEnd. A note earlier than the first bucket, or at or after windowEnd, goes nowhere. The keys
// are the buckets' starts in ms, and bucketStarts run oldest first; each list keeps start-time order.
// A burst note goes where its start is, however long it ran.
export function bucketNotes(bucketStarts: Date[], windowEnd: Date, notes: Annotation[]): Map<number, Annotation[]> {
  const end = windowEnd.getTime()
  const timed = notes.flatMap(note => (note.startTime ? [{ note, ms: timestampMs(note.startTime) }] : []))
  timed.sort((a, b) => a.ms - b.ms)

  const buckets = new Map<number, Annotation[]>()
  for (const { note, ms } of timed) {
    if (ms >= end) continue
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
