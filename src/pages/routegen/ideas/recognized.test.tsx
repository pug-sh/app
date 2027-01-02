import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeleteResponseSchema, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { AggregationType, type QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { pageEvent } from '@/test/goal-events'
import { CALL, HEADERS, have, held, inAcme, PRICING } from '@/test/goals'
import { insightsRPC } from '@/test/goals-rpc'
import {
  at,
  choices,
  chosen,
  haveEvents,
  haveIdeas,
  haveVisitors,
  INVITED,
  idea,
  large,
  mount,
  reaching,
  settle,
  shown,
  test,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { named } from '@/test/sentence'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), ideasRPCAtom: atom(ideasRPC) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const BACK = 'People coming back'
const BRINGS_BACK = 'What do you think brings people back?'
const LEADS_TO_CALL = 'What do you think leads to “Call us”?'
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name: named(name) })))
const asked = () => insightsRPC.query.mock.calls.map(([request]) => request as QueryRequest)
// Counts that stay open until the test lets them go.
const holdVisitors = (recognized: number, all?: number) => {
  const gate = held()
  haveVisitors(recognized, all, gate.call)
  return async () => {
    await gate.land(undefined)
    await settle()
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have(CALL)
  haveIdeas()
  haveEvents('page_view', 'click')
  haveVisitors(12, 4000)
})

it('leaves out coming back where nearly all visitors come without cookies, in the form too', async () => {
  have(CALL, PRICING)
  await mount()
  expect(choices()).toEqual(['Call us', 'Pricing'])
  expect(large().textContent).toBe(LEADS_TO_CALL)

  await press('reach “Call us”')
  expect(await screen.findByRole('option', { name: 'Pricing' })).toBeTruthy()
  expect(screen.queryByRole('option', { name: 'come back in the second week' })).toBeNull()
})

it.each([
  ['fewer than 1 in 10, and fewer than 300', 299, 2991, false],
  ['1 in 10', 299, 2990, true],
  ['300 of very many', 300, 90_000, true],
  ['nobody yet', 0, 0, true],
])('goes by how many could be known again: %s', async (_, recognized, all, isChoice) => {
  haveVisitors(recognized, all)
  await mount()
  expect(choices()).toEqual(isChoice ? [BACK, 'Call us'] : ['Call us'])
})

it('counts people over 30 days, and everybody only where few could be known again', async () => {
  haveVisitors(500, 90_000)
  await mount()
  const [{ spec, timeRange }, ...others] = asked()
  expect(others).toEqual([])
  expect(spec?.includeCookieless).toBe(false)
  expect(spec?.events.map(({ event, aggregation }) => [event?.kind, aggregation])).toEqual([
    ['page_view', AggregationType.UNIQUE_USERS],
  ])
  const days = (Number(timeRange?.to?.seconds) - Number(timeRange?.from?.seconds)) / 86_400
  expect(Math.floor(days)).toBe(30)
  expect(insightsRPC.query.mock.calls[0][1]).toMatchObject(HEADERS)

  cleanup()
  insightsRPC.query.mockClear()
  haveVisitors(12, 4000)
  await mount()
  expect(asked().map(request => request.spec?.includeCookieless)).toEqual([false, true])
})

// An app knows its people by their device, also where its website has no cookies.
it.each([
  ['an app', ['app_open', 'screen_view']],
  ['an app and its website', ['page_view', 'screen_view']],
  ['neither', ['paid']],
])('offers coming back without a count in %s', async (_, events) => {
  haveEvents(...events)
  await mount()
  expect(choices()).toEqual([BACK, 'Call us'])
  expect(insightsRPC.query).not.toHaveBeenCalled()
})

it('offers it as always where nobody could be counted', async () => {
  insightsRPC.query.mockRejectedValue(new ConnectError('too slow', Code.DeadlineExceeded))
  await mount()
  expect(choices()).toEqual([BACK, 'Call us'])
})

// Somebody wrote one down, and the page says what keeps it from an answer.
it('keeps it where an idea is about it, but opens with a goal', async () => {
  const few = test(Verdict.NEEDS_MORE_PEOPLE, {
    arrivalCount: 40n,
    reachedCount: 3n,
    cookielessCount: 9000n,
    countingStartTime: at('2026-06-01'),
  })
  haveIdeas(idea({ ...WAITING, test: few }))
  await mount()
  expect(choices()).toEqual([BACK, 'Call us'])
  expect(chosen()).toBe('Call us')
  // Its last test has counted them.
  expect(insightsRPC.query).not.toHaveBeenCalled()

  await press(BACK)
  expect(large().textContent).toBe('Too early to say what brings people back')
})

describe('before that is known', () => {
  // The goals are, so they don't wait, and nothing moves once it is.
  it('holds the place of the choice, and shows the rest', async () => {
    const answer = holdVisitors(500)
    await mount()
    expect(choices()).toEqual(['Call us'])
    expect(large().textContent).toBe(LEADS_TO_CALL)
    const room = screen.getByRole('group', { name: 'What do you want more of?' }).firstElementChild
    expect(room?.getAttribute('data-slot')).toBe('skeleton')
    expect(room?.textContent).toBe(BACK)

    await answer()
    expect(choices()).toEqual([BACK, 'Call us'])
    expect(chosen()).toBe('Call us')
  })

  it('waits where the page would open with it', async () => {
    have()
    const answer = holdVisitors(500)
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    await answer()
    expect(large().textContent).toBe(BRINGS_BACK)
  })

  it('waits where the page was left with it, and then opens with a goal', async () => {
    haveVisitors(500)
    const store = await mount()
    await press(BACK)
    expect(chosen()).toBe(BACK)
    cleanup()

    const answer = holdVisitors(12, 4000)
    await mount(store)
    expect(screen.getByText('Loading')).toBeTruthy()
    await answer()
    expect(choices()).toEqual(['Call us'])
    expect(large().textContent).toBe(LEADS_TO_CALL)
  })

  // It leads to what there is already, whatever the page was left with.
  it('shows the idea of a link without waiting', async () => {
    haveVisitors(500)
    haveIdeas(idea({ ...INVITED, outcome: reaching(CALL.event as NonNullable<typeof CALL.event>) }))
    const store = await mount()
    await press(BACK)
    cleanup()

    holdVisitors(500)
    shown('i1')
    await mount(store)
    expect(large().textContent).toBe('Friend invited')
    expect(chosen()).toBe('Call us')
  })

  // Counting takes a moment, and the page would be gone under someone's hands.
  it('leaves the page as it is when the last idea is deleted', async () => {
    have()
    haveIdeas(INVITED)
    shown('i1', 'open')
    await mount()
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    haveIdeas()
    const answer = holdVisitors(12, 4000)
    await press('Delete')
    await press('Delete?')
    expect(screen.queryByText('Loading')).toBeNull()
    expect(chosen()).toBe(BACK)
    expect(large().textContent).toBe(BRINGS_BACK)
    expect(document.activeElement).toBe(large())

    await answer()
    expect(chosen()).toBe(BACK)
    expect(large().textContent).toBe(BRINGS_BACK)
  })
})

// A choice without ideas can lead to writing one.
it('offers only what has ideas to who may only look', async () => {
  have(CALL, PRICING)
  haveIdeas(idea({ ...INVITED, id: 'i9', outcome: reaching(pageEvent('/pricing', '/pricing/')) }))
  await mount(inAcme(OrgRole.VIEWER))
  expect(choices()).toEqual(['Pricing'])
  expect(insightsRPC.query).not.toHaveBeenCalled()
})

it('tells who may only look that there are no ideas where it has no words for any', async () => {
  haveIdeas(idea({ id: 'x', event: { kind: 'walked' }, outcome: {} }))
  await mount(inAcme(OrgRole.VIEWER))
  expect(screen.getByText('No ideas yet.')).toBeTruthy()
  expect(screen.queryByRole('group')).toBeNull()
})
