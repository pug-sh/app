import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { resolveKind } from '@/lib/event-aliases'
import { structGet } from '@/lib/struct'
import { foldSteps, type Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { msOf } from '../../profiles/[profileId]/sessions/[sessionId]/time'
import { pathOf } from '../path-of'

// A place on the seek bar, in ms from the replay's start, and what happened there, the most telling first.
export type Mark = { at: number; steps: Step[] }

// The stretch of a replay that one page was open for, in ms from the replay's start.
export type Chapter = { from: number; to: number; path: string }

// A goal, and the ids of the events that reached it.
export type Reached = { goal: Goal; ids: Set<string> }

// The recorder loads after the page, so what happens as a page opens comes before its recording.
export const LEAD_MS = 10_000
// What takes the visitor to the next page can come just after the recording's last event.
export const TAIL_MS = 1000

// Closer together they would cover each other.
const MOST_MARKS = 60

// Every visit is full of these, so they tell the least.
const EVERYDAY = ['page_view', 'click']

export const isPageView = (event: ActivityEvent) => resolveKind(event.kind) === 'page_view'

// One page load's events. The page views around its recording tell them from those of the pages before and after.
const during = (events: ActivityEvent[], start: number, end: number) => {
  const opening = events.findLast(e => isPageView(e) && msOf(e) <= start && msOf(e) >= start - LEAD_MS)
  const leaving = events.find(e => isPageView(e) && msOf(e) > end)
  const from = opening ? msOf(opening) : start - LEAD_MS
  const to = Math.min(end + TAIL_MS, leaving ? msOf(leaving) - 1 : Number.POSITIVE_INFINITY)
  return events.filter(e => msOf(e) >= from && msOf(e) <= to)
}

// A step for each kind of event in one. In a burst of clicks on one button only the clicks say which button it was, and
// only the rage click that they were one.
const byKind = ({ events }: Step) => {
  const kinds = new Map<string, ActivityEvent[]>()
  for (const event of events) {
    const kind = resolveKind(event.kind)
    kinds.set(kind, [...(kinds.get(kind) ?? []), event])
  }
  return [...kinds.values()]
}

// What happened during one page load, from the events of the whole session, oldest first: as steps for the seek bar, and
// as rows for the list. The scrolling is left out, since the replay shows it, except where it reached a goal.
export const happenedIn = (events: ActivityEvent[], start: number, end: number, reached: Reached[] = []) => {
  const clockAt = (event: ActivityEvent) => Math.max(0, Math.min(end - start, msOf(event) - start))
  // A goal starts a step of its own, or it would be put where the clicks or the scrolling before it began.
  const reachesAnother = (event: ActivityEvent, { events }: Step) =>
    reached.some(({ ids }) => ids.has(event.eventId) && !events.some(e => ids.has(e.eventId)))
  const steps = foldSteps(during(events, start, end), start, reachesAnother)
    .filter(step => resolveKind(step.event.kind) !== 'scroll' || goalsOf([step], reached).length > 0)
    .map(step => ({ ...step, at: clockAt(step.events[0]) }))
  const rows = steps.flatMap(step =>
    byKind(step).map((events): Step => {
      const [first] = events
      // As on the seek bar, which shows the deepest of a run of scrolls.
      const event = events.includes(step.event) ? step.event : first
      return { key: first.eventId, event, events, at: clockAt(first), count: events.length }
    }),
  )
  return { steps, rows }
}

export const goalsOf = (steps: Step[], reached: Reached[]) =>
  reached.filter(({ ids }) => steps.some(({ events }) => events.some(e => ids.has(e.eventId)))).map(({ goal }) => goal)

// Where a replay's seek bar is marked.
export const marksOf = (steps: Step[], total: number, reached: Reached[]) => {
  const marks: Mark[] = []
  for (const step of steps) {
    const at = Math.min(total, step.at)
    const last = marks.at(-1)
    if (last && at - last.at <= total / MOST_MARKS) last.steps.push(step)
    else marks.push({ at, steps: [step] })
  }
  const rank = (step: Step) =>
    goalsOf([step], reached).length > 0 ? -2 : EVERYDAY.indexOf(resolveKind(step.event.kind))
  for (const { steps } of marks) steps.sort((a, b) => rank(a) - rank(b))
  return marks
}

// Shorter than this part of the bar, a page couldn't be seen on it.
const LEAST_CHAPTER = 1 / 80

// The pages of a replay, each from its view to the next one's.
export const chaptersOf = (steps: Step[], total: number, firstUrl: string): Chapter[] => {
  const opened = [{ from: 0, path: pathOf(firstUrl) }]
  for (const { event, at } of steps) {
    if (!isPageView(event)) continue
    const last = opened[opened.length - 1]
    const path = pathOf(structGet(event.autoProperties, '$url') ?? '')
    if (path === last.path || at > total * (1 - LEAST_CHAPTER)) continue
    if (at - last.from < total * LEAST_CHAPTER) last.path = path
    else opened.push({ from: at, path })
  }
  return opened.map((chapter, i) => ({ ...chapter, to: opened[i + 1]?.from ?? total }))
}
