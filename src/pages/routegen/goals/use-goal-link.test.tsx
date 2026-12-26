import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, renderHook } from '@testing-library/react'
import { Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GoalView } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalHref } from '@/lib/goal-link'
import { buttonEvent, pageEvent } from '@/test/goal-events'
import { CALL, HEADERS, have, held, inAcme, PAID, PRICING, uncounted } from '@/test/goals'
import { goalsRPC } from '@/test/goals-rpc'
import { useGoalLink } from './use-goal-link'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), annotationsRPCAtom: atom(rpc) }
})

const CONTACT = pageEvent('/contact', '/contact/')

const linkOf = async (event: EventFilter | undefined, store = inAcme()) => {
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
  const { result } = renderHook(() => useGoalLink(event), { wrapper })
  await act(async () => {})
  return result
}

beforeEach(() => {
  vi.resetAllMocks()
  have(PRICING, CALL)
})

describe('an event that is no goal yet', () => {
  it('leads to the form of a new one with the event in it', async () => {
    expect((await linkOf(CONTACT)).current).toEqual({ href: goalHref(CONTACT), isGoal: false })
  })

  it('leads nowhere for a viewer, who can set none', async () => {
    expect((await linkOf(CONTACT, inAcme(OrgRole.VIEWER))).current).toBeUndefined()
  })

  it('leads nowhere in a project that has all it can have', async () => {
    have(PRICING, CALL, PAID)
    expect((await linkOf(CONTACT)).current).toBeUndefined()
  })
})

describe('an event that is a goal', () => {
  it.each([
    ['a member', OrgRole.MEMBER],
    ['a viewer', OrgRole.VIEWER],
  ])('leads %s to that goal, opened', async (_, role) => {
    have(PRICING, CALL, PAID)
    expect((await linkOf(buttonEvent('Book a call'), inAcme(role))).current).toEqual({
      href: '/goals?open=g2',
      isGoal: true,
    })
  })
})

it('is not known until the goals are, which it asks for by their names alone', async () => {
  const { call, land } = held()
  goalsRPC.list.mockReturnValue(call)

  const link = await linkOf(CONTACT)

  expect(link.current).toBeNull()
  // With a goal, since a project that has none has nothing to count either.
  await land(uncounted([PRICING]))
  expect(link.current).toEqual({ href: goalHref(CONTACT), isGoal: false })
  expect(goalsRPC.list).toHaveBeenCalledExactlyOnceWith({ view: GoalView.BASIC }, HEADERS)
})

it.each([Code.Unavailable, Code.Unimplemented])('stays unknown where the goals cannot be read: %i', async code => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  goalsRPC.list.mockRejectedValue(new ConnectError('no', code))
  expect((await linkOf(CONTACT)).current).toBeNull()
})

it.each<[string, EventFilter | undefined]>([
  ['no event', undefined],
  ['one that no goal can be', create(EventFilterSchema, { kind: 'crawler_request' })],
])('leads nowhere from %s, and asks for nothing', async (_, event) => {
  expect((await linkOf(event)).current).toBeUndefined()
  expect(goalsRPC.list).not.toHaveBeenCalled()
})
