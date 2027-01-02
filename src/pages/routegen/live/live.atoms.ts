import { create } from '@bufbuild/protobuf'
import { atom, type Getter } from 'jotai'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import type { GetEventExplorerResponse } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { LIVE_PAGE_SIZE, LIVE_POLL_MS, LIVE_WINDOW_MS, liveTimeRange } from '@/components/live-map/live-visitors'
import { includeBotsAtom } from '@/data/bots.atoms'
import { bootProjectId } from '@/data/workspace.atoms'
import { toProtoTimeRange } from '@/lib/timestamp'

type Question = { projectId: string; windowMs: number; includeBots: boolean }

// No `events` filter is sent: the backend has no live stream (all RPCs are unary), so we pull the whole window and
// filter client-side.
const ask = (get: Getter, { projectId, windowMs, includeBots }: Question) =>
  get(activityRPCAtom).getEventExplorer(
    {
      timeRange: create(TimeRangeSchema, toProtoTimeRange(liveTimeRange(windowMs))),
      pageSize: LIVE_PAGE_SIZE,
      pageToken: '',
      events: [],
      includeBots,
      // They come without the person, who isn't there to be shown.
      excludePassive: true,
    },
    { headers: { 'x-project-id': projectId } },
  )

const keyOf = (get: Getter, { projectId, windowMs, includeBots }: Question) =>
  `${get(customerIdAtom)}/${projectId}/${windowMs}/${includeBots}`

const prefetchedAtom = atom<{ key: string; at: number; answer: Promise<GetEventExplorerResponse> } | null>(null)

// Asked at boot alongside the workspace, rather than once the map's code is in and the map is built.
export const prefetchLiveEventsAtom = atom(null, (get, set, routeProjectId: string | null) => {
  const projectId = bootProjectId(get, routeProjectId)
  if (!projectId) return
  const question = { projectId, windowMs: LIVE_WINDOW_MS, includeBots: get(includeBotsAtom) }
  const answer = ask(get, question)
  // A failure is for the page to show, and there may be no page to take it.
  answer.catch(() => {})
  set(prefetchedAtom, { key: keyOf(get, question), at: Date.now(), answer })
})

// Only the first question can take the prefetch: a poll, or a later visit, asks again.
export const fetchLiveEventsAtom = atom(null, (get, set, question: Question) => {
  const prefetched = get(prefetchedAtom)
  set(prefetchedAtom, null)
  if (prefetched?.key === keyOf(get, question) && Date.now() - prefetched.at < LIVE_POLL_MS) return prefetched.answer
  return ask(get, question)
})
