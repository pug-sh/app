import type { MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import type {
  ActivityEvent,
  GetEventExplorerRequestSchema,
  GetEventExplorerResponse,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { resolveKind } from '@/lib/event-aliases'
import { loadSession } from '../../profiles/[profileId]/sessions/[sessionId]/load'
import { msOf } from '../../profiles/[profileId]/sessions/[sessionId]/time'
import { isPageView, type Reached } from './steps'

type Query = MessageInitShape<typeof GetEventExplorerRequestSchema>

const DAY_MS = 86_400_000

// Which of a visit's events reached each goal. Only the server can match a goal's filters, so it looks for them in
// `visit`, the query that gave these events, oldest first.
export const loadReached = async (
  goals: Goal[],
  events: ActivityEvent[],
  visit: Query,
  explore: (query: Query) => Promise<GetEventExplorerResponse>,
): Promise<Reached[]> => {
  const kinds = new Set(events.map(({ kind }) => resolveKind(kind)))
  const reachedBy = async (goal: Goal) => {
    const { event } = goal
    if (!event || !kinds.has(resolveKind(event.kind))) return { goal, ids: new Set<string>() }
    const found = await loadSession((pageToken, pageSize) =>
      explore({ ...visit, events: [event], pageToken, pageSize }),
    )
    return { goal, ids: new Set(found.events.map(({ eventId }) => eventId)) }
  }
  const reached = await Promise.all(goals.map(reachedBy))

  // Landing on a goal's page isn't reaching it, unless they had been there within the day before.
  const landing = events.find(isPageView)
  if (!landing || !reached.some(({ ids }) => ids.has(landing.eventId))) return reached
  const { distinctId, kind } = landing
  const to = msOf(landing)
  const timeRange = { from: timestampFromMs(to - DAY_MS), to: timestampFromMs(to) }
  const before = await explore({ distinctId, timeRange, includeBots: true, events: [{ kind }], pageSize: 1 })
  if (before.events.length === 0) for (const { ids } of reached) ids.delete(landing.eventId)
  return reached
}
