import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { jwtFor } from '@/test/jwt'

const { getEventExplorer } = vi.hoisted(() => ({ getEventExplorer: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), activityRPCAtom: atom({ getEventExplorer }) }
})

const { LIVE_POLL_MS, LIVE_WINDOW_MS } = await import('@/components/live-map/live-visitors')
const { lastOrgIdAtom, rememberLastProjectAtom } = await import('@/data/workspace.atoms')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const { fetchLiveEventsAtom, prefetchLiveEventsAtom } = await import('./live.atoms')

const question = { projectId: 'p1', windowMs: LIVE_WINDOW_MS, includeBots: false }

const restoring = () => {
  const store = createStore()
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(lastOrgIdAtom, 'org-a')
  store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'p1' })
  return store
}

beforeEach(() => {
  getEventExplorer.mockReset().mockImplementation(async () => create(GetEventExplorerResponseSchema))
})

it('answers only the first question with what was asked at boot', async () => {
  const store = restoring()
  store.set(prefetchLiveEventsAtom, 'p1')
  expect(getEventExplorer).toHaveBeenCalledTimes(1)
  expect(getEventExplorer.mock.calls[0][1]).toEqual({ headers: { 'x-project-id': 'p1' } })

  const answer = await store.set(fetchLiveEventsAtom, question)
  expect(getEventExplorer).toHaveBeenCalledTimes(1)
  expect(answer).toBe(await getEventExplorer.mock.results[0].value)

  await store.set(fetchLiveEventsAtom, question)
  expect(getEventExplorer).toHaveBeenCalledTimes(2)
})

// A push or a renewal would put somebody on the map who isn't there. The server leaves them out, so that they don't use
// up the events one answer holds.
it('asks for active events only, at boot and after', async () => {
  const store = restoring()
  store.set(prefetchLiveEventsAtom, 'p1')
  await store.set(fetchLiveEventsAtom, { ...question, windowMs: 60_000 })
  expect(getEventExplorer.mock.calls.map(([asked]) => asked.excludePassive)).toEqual([true, true])
})

it.each([
  ['another project', { ...question, projectId: 'p2' }],
  ['another window', { ...question, windowMs: 60_000 }],
  ['bots too', { ...question, includeBots: true }],
])('asks again for %s', async (_, other) => {
  const store = restoring()
  store.set(prefetchLiveEventsAtom, null)
  await store.set(fetchLiveEventsAtom, other)
  expect(getEventExplorer).toHaveBeenCalledTimes(2)
  expect(getEventExplorer.mock.calls[1][1]).toEqual({ headers: { 'x-project-id': other.projectId } })
})

it('asks again for another account', async () => {
  const store = restoring()
  store.set(prefetchLiveEventsAtom, 'p1')
  store.set(jwtAtom, jwtFor('cust-2'))
  await store.set(fetchLiveEventsAtom, question)
  expect(getEventExplorer).toHaveBeenCalledTimes(2)
})

it('asks again once a poll would have', async () => {
  vi.useFakeTimers()
  try {
    const store = restoring()
    store.set(prefetchLiveEventsAtom, 'p1')
    vi.advanceTimersByTime(LIVE_POLL_MS)
    await store.set(fetchLiveEventsAtom, question)
    expect(getEventExplorer).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('asks nothing at boot about a project this browser has not opened last', () => {
  restoring().set(prefetchLiveEventsAtom, 'p2')
  expect(getEventExplorer).not.toHaveBeenCalled()
})
