import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { atom, type Getter } from 'jotai'
import { selectAtom, unwrap } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import type { RecordingSummary } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { EventExplorerSortDirection } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { activityRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { tsToDate } from '@/lib/timestamp'
import { goalsAtom } from '../goals/goals.atoms'
import { profileFamilyAtom } from '../profiles/[profileId]/_data'
import { loadSession } from '../profiles/[profileId]/sessions/[sessionId]/load'
import { loadReached } from './[sessionId]/reached'
import { LEAD_MS, TAIL_MS } from './[sessionId]/steps'

// The list as it was last shown. A replay opened from it starts with what the list knew, and has a next one.
export const listAtom = atom<{ projectId: string | undefined; replays: RecordingSummary[] } | null>(null)

// From its first recorded moment to its last, in ms.
export type Span = { start: number; end: number }

export const spanOf = (replay: RecordingSummary): Span => {
  const start = tsToDate(replay.startTime)?.getTime() ?? 0
  return { start, end: tsToDate(replay.endTime)?.getTime() ?? start }
}

// With its times, since a visit that is still going on grows.
export const visitKey = (sessionId: string, { start, end }: Span) => `${sessionId} ${start} ${end}`

// Its events, oldest first, with those just before and after its recording.
const queryOf = (key: string) => {
  const [sessionId, start, end] = key.split(' ')
  return {
    sessionId,
    timeRange: { from: timestampFromMs(Number(start) - LEAD_MS), to: timestampFromMs(Number(end) + TAIL_MS) },
    includeBots: true,
    sortDirection: EventExplorerSortDirection.ASCENDING,
  }
}

// What is known about a visit besides its recording, which can be watched without it. Undefined while it is looked up.
type Found<T> = { data: T; error?: undefined } | { data: null; error: unknown }

export const pendingAtom = atom(undefined)

const failed = new Set<() => void>()
/** Has what couldn't be looked up asked for again, once whatever shows it is drawn again. */
export const forgetFailed = () => {
  for (const forget of failed) forget()
  failed.clear()
}

// `source` is the family it reads, which would keep the failure.
const lookup = <T>(load: (get: Getter, key: string) => Promise<T>, source?: { remove: (key: string) => void }) => {
  const family = atomFamily((key: string) =>
    unwrap(
      atom(async (get): Promise<Found<T>> => {
        try {
          return { data: await load(get, key) }
        } catch (error) {
          console.error('Looking up a visit failed; its replay is shown without:', error)
          failed.add(() => {
            family.remove(key)
            source?.remove(key)
          })
          return { data: null, error }
        }
      }),
    ),
  )
  return family
}

/** Who a distinct ID is. */
export const personFamilyAtom = lookup((get, distinctId) => get(profileFamilyAtom(distinctId)), profileFamilyAtom)

const eventsFamilyAtom = atomFamily((key: string) =>
  atom(async get => {
    const activityRPC = get(activityRPCAtom)
    const headers = get(projectHeaderAtom)
    const { events } = await loadSession((pageToken, pageSize) =>
      activityRPC.getEventExplorer({ ...queryOf(key), pageToken, pageSize }, { headers }),
    )
    return events
  }),
)

/** What a visit did. */
export const visitEventsFamilyAtom = lookup((get, key) => get(eventsFamilyAtom(key)), eventsFamilyAtom)

const sameGoals = (a: Goal[] | null, b: Goal[] | null) =>
  a === b || (a?.length === b?.length && !!a?.every(({ id, etag }, i) => id === b?.[i].id && etag === b[i].etag))
// The same goals read again would have every visit asked about again.
const currentGoalsAtom = selectAtom(goalsAtom, result => result?.goals ?? null, sameGoals)

/** The goals a visit reached. */
export const visitGoalsFamilyAtom = lookup(async (get, key) => {
  const goals = get(currentGoalsAtom) ?? []
  const activityRPC = get(activityRPCAtom)
  const headers = get(projectHeaderAtom)
  if (goals.length === 0) return []
  const reached = await loadReached(goals, await get(eventsFamilyAtom(key)), queryOf(key), query =>
    activityRPC.getEventExplorer(query, { headers }),
  )
  return reached.filter(({ ids }) => ids.size > 0)
})
