import { timestampMs } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { civilToInstant, floorToZoneBucket, zonedCivil, zoneOffsetMs } from '@/lib/timezone'

export const MINUTE_MS = 60_000
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS

// The shortest and longest range the server takes.
const RANGE_MIN_MS = MINUTE_MS
export const RANGE_MAX_MS = 400 * DAY_MS

// How long an ongoing note runs before its drawer asks whether it still does.
export const STILL_RUNNING_AFTER_MS = 14 * DAY_MS

// When a note is: at a moment, over a range, or ongoing from a moment on.
export interface NoteTime {
  start: Date
  end?: Date
  ongoing?: boolean
}

export const noteShape = (note: Annotation) => {
  if (note.ongoing) return 'ongoing'
  return note.endTime ? 'range' : 'point'
}

const dateOf = (time: Annotation['startTime']) => new Date(time ? timestampMs(time) : 0)

// Where a note runs, an ongoing one to now. A burst ends at its last visitor's arrival, so it is still on then; a
// person's range is over at its end.
export const noteSpan = (note: Annotation, now: Date) => {
  const start = dateOf(note.startTime)
  const end = note.ongoing ? now : dateOf(note.endTime ?? note.startTime)
  return { start, end: end < start ? start : end, inclusive: note.origin === Origin.BURST }
}

export const startsDay = (time: Date, timeZone: string) =>
  floorToZoneBucket(time, Granularity.DAY, timeZone).getTime() === time.getTime()

// How long a range is, as people count it: a day is the calendar's, though one on which the clocks change has 23 or 25
// hours. Less than a day is the time that goes by.
export const rangeMs = (start: Date, end: Date, timeZone: string) => {
  const elapsed = end.getTime() - start.getTime()
  if (startsDay(start, timeZone) && startsDay(end, timeZone)) return Math.round(elapsed / DAY_MS) * DAY_MS
  const onCalendar = elapsed + zoneOffsetMs(timeZone, end) - zoneOffsetMs(timeZone, start)
  return onCalendar < DAY_MS ? elapsed : onCalendar
}

const UNITS = [
  { unit: 'day', size: DAY_MS },
  { unit: 'hour', size: HOUR_MS },
  { unit: 'minute', size: MINUTE_MS },
]

// By the largest unit and the next one down: "6 days 9 hours".
export const formatSpan = (ms: number) => {
  const largest = UNITS.findIndex(({ size }) => ms >= size)
  if (largest < 0) return 'under a minute'
  let left = ms
  const counts = UNITS.slice(largest, largest + 2).flatMap(({ unit, size }) => {
    const count = Math.floor(left / size)
    left %= size
    return count > 0 ? [`${count} ${unit}${count === 1 ? '' : 's'}`] : []
  })
  return counts.join(' ')
}

export const floorToMinute = (time: Date) => new Date(Math.floor(time.getTime() / MINUTE_MS) * MINUTE_MS)

// A zone's offset from UTC at a time, in ms. Taken at the start of its minute: zoneOffsetMs reads it off a clock
// without milliseconds, so it would be out by the time's own.
export const offsetAt = (time: Date, timeZone: string) => zoneOffsetMs(timeZone, floorToMinute(time))

export type EndPreset = 'hour' | 'day' | 'week' | 'now' | 'ongoing'

// How a note that starts then ends by a preset. A day and a week end at the same time on the calendar.
export const endPreset = (start: Date, preset: EndPreset, timeZone: string, now: Date) => {
  if (preset === 'ongoing') return { ongoing: true }
  if (preset === 'now') return { end: floorToMinute(now), ongoing: false }
  if (preset === 'hour') return { end: new Date(start.getTime() + HOUR_MS), ongoing: false }
  const civil = zonedCivil(start, timeZone)
  const days = preset === 'day' ? 1 : 7
  // A day whose midnight the clocks skip starts at 01:00, which isn't where the day after it does.
  const hour = startsDay(start, timeZone) ? 0 : civil.hour
  return { end: civilToInstant({ ...civil, hour, day: civil.day + days }, timeZone), ongoing: false }
}

// Whether the server holds a range to its 400 days: a new note's, and an edit's that moves an end, unless an ongoing note
// ends from where it started. So a note that ran longer can end, and keeps its length through later edits.
export const rangeCapped = (
  { start, end }: { start: Date; end?: Date },
  stored?: { start: Date; end?: Date; ongoing: boolean },
) => {
  if (!stored) return true
  const startKept = start.getTime() === stored.start.getTime()
  if (startKept && end?.getTime() === stored.end?.getTime()) return false
  return !(stored.ongoing && startKept)
}

// Why the server would refuse a range, held to 400 days where rangeCapped says it is.
export const rangeError = (start: Date, end: Date, capped = true) => {
  const ms = end.getTime() - start.getTime()
  if (ms < 0) return 'The end must be after the start.'
  if (ms < RANGE_MIN_MS) return 'A range lasts at least a minute.'
  return capped && ms > RANGE_MAX_MS ? 'A range can last at most 400 days.' : undefined
}

// How many lanes ranges that overlap take, before the rest share one more.
export const MAX_LANES = 3

// The lane each range draws in, so that none covers another. A lane is free again once its last range has ended.
export const assignLanes = <T extends { start: Date; end: Date }>(ranges: T[]) => {
  const ends: Date[] = []
  const lanes = new Map<T, number>()
  for (const range of ranges.toSorted((a, b) => a.start.getTime() - b.start.getTime())) {
    const free = ends.findIndex(last => last <= range.start)
    const lane = free < 0 ? ends.length : free
    if (lane < MAX_LANES) ends[lane] = range.end
    lanes.set(range, lane)
  }
  return lanes
}

// The ranges that run into a bucket from the one before it.
export const rangesInto = (bucket: Date, notes: Annotation[], now: Date) =>
  notes.filter(note => {
    const { start, end, inclusive } = noteSpan(note, now)
    return start < bucket && (end > bucket || (inclusive && end.getTime() === bucket.getTime()))
  })
