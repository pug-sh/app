// @vitest-environment node
import { create } from '@bufbuild/protobuf'
import { timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it, vi } from 'vitest'
import {
  ActivityEventSchema,
  EventExplorerSortDirection,
  type GetEventExplorerRequest,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { GoalSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { loadReached } from './reached'

const start = Date.UTC(2026, 8, 1, 10)
const event = (kind: string, at: number) =>
  create(ActivityEventSchema, {
    eventId: `${kind} ${at}`,
    distinctId: 'ana',
    kind,
    occurTime: timestampFromMs(start + at),
  })
const goal = (kind: string) => create(GoalSchema, { id: kind, displayName: kind, event: { kind } })
const visit = { sessionId: 's1', includeBots: true, sortDirection: EventExplorerSortDirection.ASCENDING }

// A server that knows this visit and the page views of the day before it, and matches a goal by its kind alone. It
// answers a page at a time, the newest first unless it is asked for the oldest.
const reachedBy = async (
  goals: string[],
  events: ReturnType<typeof event>[],
  before: ReturnType<typeof event>[] = [],
) => {
  const explore = vi.fn(async (query: object) => {
    const { sessionId, events: wanted, sortDirection, pageSize, pageToken } = query as GetEventExplorerRequest
    const found = sessionId ? events.filter(({ kind }) => wanted.some(each => each.kind === kind)) : before
    if (sortDirection !== EventExplorerSortDirection.ASCENDING) found.reverse()
    const from = Number(pageToken || 0)
    const next = from + pageSize < found.length ? `${from + pageSize}` : ''
    return create(GetEventExplorerResponseSchema, { events: found.slice(from, from + pageSize), nextPageToken: next })
  })
  const reached = await loadReached(goals.map(goal), events, visit, explore)
  return { ids: reached.map(({ ids }) => [...ids]), asked: explore.mock.calls.map(([query]) => query) }
}

describe('loadReached', () => {
  it('asks only for the goals that the visit can have reached', async () => {
    const { ids, asked } = await reachedBy(['purchase', 'signup'], [event('page_view', 0), event('purchase', 5000)])
    expect(ids).toEqual([['purchase 5000'], []])
    expect(asked).toMatchObject([{ ...visit, events: [{ kind: 'purchase' }] }])
  })

  it('finds all that reached one, however many', async () => {
    const beats = Array.from({ length: 2500 }, (_, i) => event('beat', i))
    const { ids } = await reachedBy(['beat'], beats)
    expect(ids[0]).toEqual(beats.map(({ eventId }) => eventId))
  })

  it('leaves out the page they landed on, and not one they went to', async () => {
    const { ids, asked } = await reachedBy(['page_view'], [event('page_view', 0), event('page_view', 5000)])
    expect(ids).toEqual([['page_view 5000']])
    const { distinctId, timeRange } = asked[1] as GetEventExplorerRequest
    expect([distinctId, timestampMs(timeRange!.from!), timestampMs(timeRange!.to!)]).toEqual([
      'ana',
      start - 86_400_000,
      start,
    ])
  })

  it('counts it when they had come earlier that day', async () => {
    const { ids } = await reachedBy(['page_view'], [event('page_view', 0)], [event('page_view', -3_600_000)])
    expect(ids).toEqual([['page_view 0']])
  })
})
