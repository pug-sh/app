// @vitest-environment node
import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { GoalSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { happenedIn, marksOf } from './steps'

const start = Date.UTC(2026, 8, 1, 10)
const event = (kind: string, at: number, customProperties = {}) =>
  create(ActivityEventSchema, {
    eventId: `${kind} ${at}`,
    kind,
    occurTime: timestampFromMs(start + at),
    customProperties,
  })

const marks = (total: number, ...events: ReturnType<typeof event>[]) =>
  marksOf(happenedIn(events, start, start + total).steps, total, []).map(({ at, steps }) => [
    at,
    ...steps.map(step => step.event.kind),
  ])

describe('marksOf', () => {
  it('marks where each thing happened, and leaves out the scrolling', () => {
    const events = [event('page_view', 0), event('scroll', 2000), event('click', 4000), event('signup', 9000)]
    expect(marks(10_000, ...events)).toEqual([
      [0, 'page_view'],
      [4000, 'click'],
      [9000, 'signup'],
    ])
  })

  it('puts what is too close to tell apart in one mark, the most telling first', () => {
    const events = [event('click', 5000), event('page_view', 5050), event('signup', 5100), event('click', 5200)]
    expect(marks(10_000, ...events)).toEqual([
      [5000, 'signup', 'page_view', 'click'],
      [5200, 'click'],
    ])
  })

  it('makes one of the clicks on one spot', () => {
    const at = { x: 10, y: 10, text: 'Buy' }
    const events = [event('click', 3000, at), event('click', 3300, at), event('dead_click', 3800, at)]
    expect(marks(10_000, ...events)).toEqual([[3000, 'dead_click']])
    expect(happenedIn(events, start, start + 10_000).steps[0].count).toBe(2)
  })

  // The recorder has yet to load then.
  it('puts what happened as the page opened at the start', () => {
    const events = [event('click', -900), event('page_view', -800), event('purchase', -790), event('click', 5000)]
    expect(marks(10_000, ...events)).toEqual([
      [0, 'purchase', 'page_view'],
      [5000, 'click'],
    ])
  })

  it('puts what made a recording start at its start, and not what came long before', () => {
    const events = [event('page_view', -60_000), event('add_to_cart', -30_000), event('rage_click', -500)]
    expect(marks(10_000, ...events)).toEqual([[0, 'rage_click']])
  })

  it('ends with what led to the next page, and leaves that page to its own recording', () => {
    const events = [event('form_submit', 10_002), event('page_view', 10_400), event('purchase', 10_410)]
    expect(marks(10_000, ...events)).toEqual([[10_000, 'form_submit']])
    expect(marks(10_000, event('click', 11_500))).toEqual([])
  })

  it('never has more marks than have room', () => {
    const events = Array.from({ length: 1000 }, (_, i) => event('beat', i * 10))
    expect(marks(10_000, ...events).length).toBeLessThanOrEqual(60)
    expect(marks(0, event('a', 0), event('b', 0))).toEqual([[0, 'a', 'b']])
  })

  it('puts what reached a goal before all else in its mark', () => {
    const events = [event('signup', 5000), event('click', 5010)]
    const goal = create(GoalSchema, { displayName: 'Book a call' })
    const { steps } = happenedIn(events, start, start + 10_000)
    const [mark] = marksOf(steps, 10_000, [{ goal, ids: new Set(['click 5010']) }])
    expect(mark.steps.map(step => step.event.kind)).toEqual(['click', 'signup'])
  })
})

describe('the rows of the list', () => {
  const rows = (total: number, ...events: ReturnType<typeof event>[]) =>
    happenedIn(events, start, start + total).rows.map(({ at, event, count }) => [at, event.kind, count])

  it('say how often a button was pressed in a burst, and apart from that what the burst was', () => {
    const at = { x: 10, y: 10 }
    const clicks = [3000, 3100, 3200].map(ms => event('click', ms, { ...at, text: 'Buy' }))
    const reports = [event('rage_click', 3210, at), event('dead_click', 3500, at), event('dead_click', 3600, at)]
    const events = [...clicks, ...reports, event('purchase', 6000)]
    expect(rows(10_000, ...events)).toEqual([
      [3000, 'click', 3],
      [3210, 'rage_click', 1],
      [3500, 'dead_click', 2],
      [6000, 'purchase', 1],
    ])
  })

  it('never lie outside the replay', () => {
    const at = { x: 10, y: 10, text: 'Buy' }
    expect(rows(10_000, event('click', -500, at), event('dead_click', 200, at), event('signup', 10_800))).toEqual([
      [0, 'click', 1],
      [200, 'dead_click', 1],
      [10_000, 'signup', 1],
    ])
  })
})
