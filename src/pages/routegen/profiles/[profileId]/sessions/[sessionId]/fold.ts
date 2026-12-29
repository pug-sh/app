import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { resolveKind } from '@/lib/event-aliases'
import { structGet } from '@/lib/struct'
import { msOf } from './time'

// One step of a chapter: an event, or a run of repeats shown as the one that says the most.
export type Step = {
  key: string // the run's first event id
  event: ActivityEvent // the event the step shows
  events: ActivityEvent[] // every event it stands for
  at: number // ms from the session's first event to the run's first event
  count: number // scrolls, or the clicks of a click run; 1 for anything else
  newTab?: boolean // a page view that opened a background tab (story.ts)
}

// A click run's signals, weakest first. The browser SDK sends every click, a dead click half a second after a click
// that changed nothing, and a rage click as a burst reaches its fourth click (frustration.ts).
const STRENGTH = new Map([
  ['click', 1],
  ['dead_click', 2],
  ['rage_click', 3],
])

// The SDK's own radius for a burst: clicks closer than this on both axes landed on one spot.
const SPOT_PX = 40

type Run = {
  step: Step
  kind: string // its first event's
  depth: number // a run of scrolls: the deepest percent so far
  x?: number // a run of clicks: where its first one landed
  y?: number
  text?: string // a run of clicks: unset until a click or dead click arrives
  clicks: number // a run of clicks: the plain ones
  strength: number // a run of clicks: the strongest signal so far
}

const numberOf = (event: ActivityEvent, key: string) => {
  const value = Number(structGet(event.customProperties, key))
  return Number.isFinite(value) ? value : undefined
}

// A rage click carries no text. A click or dead click without one has an empty one.
const textOf = (event: ActivityEvent, kind: string) =>
  kind === 'rage_click' ? undefined : (structGet(event.customProperties, 'text') ?? '')

// A dead click's text is cut at 20 characters and a click's at 50, so two texts agree as far as the shorter goes.
const sameText = (a: string, b: string) => a === b || (a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a)))

const startRun = (event: ActivityEvent, kind: string, start: number) => ({
  step: { key: event.eventId, event, events: [event], at: msOf(event) - start, count: 1 },
  kind,
  depth: numberOf(event, 'percent') ?? Number.NEGATIVE_INFINITY,
  x: numberOf(event, 'x'),
  y: numberOf(event, 'y'),
  text: STRENGTH.has(kind) ? textOf(event, kind) : undefined,
  clicks: kind === 'click' ? 1 : 0,
  strength: STRENGTH.get(kind) ?? 0,
})

const joinsClicks = (run: Run, event: ActivityEvent, kind: string) => {
  if (!STRENGTH.has(kind) || !STRENGTH.has(run.kind)) return false
  const x = numberOf(event, 'x')
  const y = numberOf(event, 'y')
  if (x === undefined || y === undefined || run.x === undefined || run.y === undefined) return false
  if (Math.abs(x - run.x) >= SPOT_PX || Math.abs(y - run.y) >= SPOT_PX) return false
  const text = textOf(event, kind)
  return text === undefined || run.text === undefined || sameText(run.text, text)
}

// A run of clicks counts its clicks: rage and dead clicks report on clicks and add none. With click capture off there
// are none, and the rage click says how many there were.
const countOf = (run: Run) => {
  if (!STRENGTH.has(run.kind)) return run.step.events.length
  if (run.clicks > 0) return run.clicks
  const shown = run.step.event
  if (resolveKind(shown.kind) !== 'rage_click') return 1
  return numberOf(shown, 'clickCount') ?? numberOf(shown, 'click_count') ?? 1
}

// Folds one chapter's events, oldest first, into steps: a run of scrolls into its deepest, and clicks on one spot into
// the strongest signal among them. Anything else is a step of its own. Nothing is dropped: a folded step counts what
// it stands for, and keeps the event it shows.
export const foldSteps = (
  events: ActivityEvent[],
  start: number,
  // Whether an event begins a step where it could have joined the last one.
  standsOut?: (event: ActivityEvent, last: Step) => boolean,
) => {
  const runs: Run[] = []
  for (const event of events) {
    const kind = resolveKind(event.kind)
    const last = runs.at(-1)
    const run = last && standsOut?.(event, last.step) ? undefined : last
    if (run && kind === 'scroll' && run.kind === 'scroll') {
      run.step.events.push(event)
      // The deepest shows, the later one on a tie.
      const depth = numberOf(event, 'percent') ?? Number.NEGATIVE_INFINITY
      if (depth >= run.depth) {
        run.depth = depth
        run.step.event = event
      }
    } else if (run && joinsClicks(run, event, kind)) {
      run.step.events.push(event)
      if (kind === 'click') run.clicks += 1
      run.text ??= textOf(event, kind)
      // The strongest signal shows, the later one on a tie, so a run of plain clicks shows its last.
      const strength = STRENGTH.get(kind) ?? 0
      if (strength >= run.strength) {
        run.strength = strength
        run.step.event = event
      }
    } else {
      runs.push(startRun(event, kind, start))
    }
  }
  return runs.map(run => ({ ...run.step, count: countOf(run) }))
}
