import { type Timestamp, timestampMs } from '@bufbuild/protobuf/wkt'
import type { RecordingStream } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { FULL_SNAPSHOT, type ReplayEvent } from './load'

// All times here are in ms from the start of the visit, but for an event's own.
type Stretch = { from: number; to: number }

export type PageLoad = Stretch & { streamId: string; url: string }

// A page load, or several that overlap, as those of two tabs do. Which of them to show is known once all are loaded.
export type Part = Stretch & { loads: PageLoad[] }

// The stretch of a visit that one page load is shown for. Its recording begins at `start`, which can be long before.
export type Turn = Stretch & { load: PageLoad; events: ReplayEvent[]; start: number }

// What rrweb calls moving the mouse, pressing, scrolling, touching and dragging. Not typing: a script fills in fields
// too, also in a tab that nobody is looking at.
const VISITOR_SOURCES = [1, 2, 3, 6, 12]

// Nobody has a look at a tab in less.
const LEAST_TURN_MS = 1000

// A click that leads to the next page is tracked just after the last thing that was recorded.
const LATE_MS = 100

export const msOf = (time: Timestamp | undefined) => (time ? timestampMs(time) : 0)

// Which one to show for a moment: the last to begin of those it is in, or else the next.
export const indexAt = (stretches: Stretch[], at: number) => {
  const open = stretches.findLastIndex(({ from, to }) => from <= at && at <= to + LATE_MS)
  if (open >= 0) return open
  const next = stretches.findIndex(({ from }) => from > at)
  return next < 0 ? stretches.length - 1 : next
}

export const loadsOf = (streams: RecordingStream[], visitStart: number) =>
  streams.map(({ streamId, pageUrl, startTime, endTime }): PageLoad => {
    return { streamId, url: pageUrl, from: msOf(startTime) - visitStart, to: msOf(endTime) - visitStart }
  })

export const partsOf = (loads: PageLoad[]) => {
  const parts: Part[] = []
  for (const load of loads) {
    const last = parts.at(-1)
    if (last && load.from < last.to) {
      last.loads.push(load)
      last.to = Math.max(last.to, load.to)
    } else {
      parts.push({ from: load.from, to: load.to, loads: [load] })
    }
  }
  return parts
}

const isVisitors = (event: ReplayEvent) => event.type === 3 && VISITOR_SOURCES.includes(event.data.source)

// What to show of a part, and when: the tab that opened last or that the visitor last did something in. `recorded` has
// the events of each of its page loads.
export const turnsOf = ({ loads }: Part, recorded: ReplayEvent[][], visitStart: number) => {
  const clockOf = ({ timestamp }: ReplayEvent) => timestamp - visitStart
  const claims = loads.flatMap((load, i) => {
    // Anyone can upload a recording, with events in it from outside the times it was sent with.
    const events = recorded[i].filter(event => clockOf(event) >= load.from && clockOf(event) <= load.to)
    const snapshot = events.find(({ type }) => type === FULL_SNAPSHOT)
    if (!snapshot) return []
    const start = clockOf(events[0])
    // There is nothing to show before. Just after it, rrweb draws it at once, and not in one of the next frames.
    const from = Math.min(load.to, clockOf(snapshot) + 1)
    return [from, ...events.filter(isVisitors).map(event => Math.max(from, clockOf(event)))].map(at => {
      return { at, load, events, start }
    })
  })
  const turns: Turn[] = []
  for (const { at, load, events, start } of claims.sort((a, b) => a.at - b.at)) {
    let last = turns.at(-1)
    if (last?.load === load) continue
    // A tab that opened behind the one in use, or whose window the pointer only crossed.
    if (last && at - last.from < LEAST_TURN_MS && at < last.load.to) {
      turns.pop()
      last = turns.at(-1)
    }
    if (last?.load === load) {
      last.to = load.to
      continue
    }
    if (last) last.to = Math.min(last.load.to, at)
    turns.push({ load, events, start, from: at, to: load.to })
  }
  return turns
}

// What rrweb plays for a turn: all that was recorded up to its end. It skips ahead only to what the visitor did, so a
// scroll of nothing stands at the end.
export const eventsOf = ({ events, start, to }: Turn): ReplayEvent[] => {
  const timestamp = events[0].timestamp + to - start
  const end: ReplayEvent = { type: 3, data: { source: 3, id: -1, x: 0, y: 0 }, timestamp }
  return [...events.filter(event => event.timestamp <= timestamp), end]
}
