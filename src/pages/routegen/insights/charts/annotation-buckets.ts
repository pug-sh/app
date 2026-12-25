import { timestampMs } from '@bufbuild/protobuf/wkt'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { assignLanes, noteShape, noteSpan } from './note-ranges'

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

export interface Bucket {
  start: Date
  end: Date
}

export const isSameSpan = (a: Bucket, b: Bucket) =>
  a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime()

// A bucket as its chart counts it, which the window's own start or end can cut short. A page keeps its last result on
// screen while the next one loads, so for a moment the window can be another's, and then the bucket stays whole.
export const cutToChart = ({ start, end }: Bucket, window: { from: Date; to: Date }) => {
  const from = new Date(Math.max(start.getTime(), window.from.getTime()))
  const to = new Date(Math.min(end.getTime(), window.to.getTime()))
  return from < to ? { from, to } : { from: start, to: end }
}

// Where a note's chip goes: at its start, or at the first bucket's for a range from before that. brief is one shorter
// than a bucket, which has no bar, and live an ongoing one on a chart that runs to now.
export interface PlacedChip {
  note: Annotation
  at: Date
  brief: boolean
  startedBefore: boolean
  live: boolean
}

// What a range covers of the buckets, for its bar in the rail and its band in the plot. hasBand is whether it shows one
// unasked: not one written on another chart, nor one that another of the chart's own covers some of, as two bands would
// mix into a tint of neither. live is as on its chip.
export interface RangeBar {
  note: Annotation
  start: Date
  end: Date
  lane: number
  hasBand: boolean
  startedBefore: boolean
  continues: boolean
  live: boolean
}

// whole are the ranges that cover all of it, which have neither a chip nor a bar.
export interface PlacedNotes {
  chips: PlacedChip[]
  bars: RangeBar[]
  whole: Annotation[]
  lanes: number
}

// Where each note goes on a chart of these buckets, oldest first, whose window ends at windowEnd. With wholeBuckets a
// range covers all of each bucket it is on in, as a chart of bars draws it. muted has the ids of those written on a
// chart of other events.
export function placeNotes(
  notes: Annotation[],
  buckets: Bucket[],
  windowEnd: Date,
  { now, wholeBuckets, muted }: { now: Date; wholeBuckets: boolean; muted: ReadonlySet<string> },
): PlacedNotes {
  const placed: PlacedNotes = { chips: [], bars: [], whole: [], lanes: 0 }
  const last = buckets.at(-1)
  // A page keeps its last result on screen while the next one loads, so for a moment the window can be another's.
  if (!last || windowEnd <= buckets[0].start) return placed
  const from = buckets[0].start.getTime()
  const to = Math.min(last.end.getTime(), windowEnd.getTime())
  const starts = buckets.map(({ start }) => start)
  const bucketAt = (ms: number) => buckets[lastStartAtOrBefore(starts, ms)]

  const bars: Omit<RangeBar, 'lane' | 'hasBand'>[] = []
  for (const note of notes) {
    if (!note.startTime) continue
    const span = noteSpan(note, now)
    const start = span.start.getTime()
    const end = span.end.getTime()
    const lastOn = Math.max(start, span.inclusive ? end : end - 1)
    if (start >= to || lastOn < from) continue

    const shape = noteShape(note)
    const startedBefore = start < from
    const live = shape === 'ongoing' && span.start <= now && now < last.end
    const at = new Date(Math.max(start, from))
    if (start <= from && end >= to) {
      placed.whole.push(note)
      continue
    }
    const bucket = bucketAt(at.getTime())
    const brief = shape !== 'point' && end - start < bucket.end.getTime() - bucket.start.getTime()
    placed.chips.push({ note, at, brief, startedBefore, live })
    if (shape === 'point' || brief) continue

    bars.push({
      note,
      start: wholeBuckets ? bucket.start : at,
      end: wholeBuckets ? bucketAt(Math.min(lastOn, to - 1)).end : new Date(Math.min(end, to)),
      startedBefore,
      // A closed window ends a millisecond before the day it runs to. A live one ended when its page was opened, which
      // an ongoing note has gone on past ever since.
      continues: shape === 'ongoing' ? !live : end > to + 1,
      live,
    })
  }

  const lanes = assignLanes(bars)
  const own = bars.filter(({ note }) => !muted.has(note.id))
  placed.bars = bars.map(bar => ({
    ...bar,
    lane: lanes.get(bar) ?? 0,
    hasBand: own.includes(bar) && !own.some(each => each !== bar && each.start < bar.end && bar.start < each.end),
  }))
  placed.lanes = Math.max(0, ...placed.bars.map(({ lane }) => lane + 1))
  return placed
}

// The index of the last start at or before ms, or -1 when every start is after it.
export function lastStartAtOrBefore(starts: Date[], ms: number) {
  let lo = 0
  let hi = starts.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (starts[mid].getTime() <= ms) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
