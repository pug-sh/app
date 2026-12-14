import { timestampMs } from '@bufbuild/protobuf/wkt'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// A note goes to the last bucket starting at or before its start_time, when that time is before
// windowEnd. A note earlier than the first bucket, or at or after windowEnd, goes nowhere. The keys
// index bucketStarts, which run oldest first; each list keeps start-time order. A burst note goes
// where its start is, however long it ran.
export function bucketNotes(bucketStarts: Date[], windowEnd: Date, notes: Annotation[]): Map<number, Annotation[]> {
  const end = windowEnd.getTime()
  const timed = notes.flatMap(note => (note.startTime ? [{ note, ms: timestampMs(note.startTime) }] : []))
  timed.sort((a, b) => a.ms - b.ms)

  const buckets = new Map<number, Annotation[]>()
  for (const { note, ms } of timed) {
    if (ms >= end) continue
    const i = lastStartAtOrBefore(bucketStarts, ms)
    if (i < 0) continue
    const bucket = buckets.get(i)
    if (bucket) bucket.push(note)
    else buckets.set(i, [note])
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
