import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { CreateResponseSchema, UpdateResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { pageEvent } from '@/test/goal-events'
import { CALL, goal, HEADERS, have, held, inAcme, PAID, PRICING } from '@/test/goals'
import { goalsRPC } from '@/test/goals-rpc'
import { EXPORTED, haveIdeas, INVITED, idea, mount, SHARES, test, UNTESTED, WAITING } from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { named } from '@/test/sentence'
import { tap } from '@/test/tap'
import { loadGoalsAtom } from '../goals/goals.atoms'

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

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: named(name) })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const row = (name: string) => within(screen.getByText(name).closest('tbody') as HTMLElement)
const asGoal = ({ event }: Idea, id = 'g9') => goal({ id, displayName: 'Invited', event })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  // The server answers with the goal as it is stored then.
  goalsRPC.create.mockImplementation(async (sent: object) =>
    create(CreateResponseSchema, { goal: { ...sent, id: 'g9', etag: '1' } }),
  )
  goalsRPC.update.mockImplementation(async (sent: object) =>
    create(UpdateResponseSchema, { goal: { ...sent, etag: '9' } }),
  )
})

it('is offered only for what holds up, to who may set goals', async () => {
  const unsure = idea({ id: 'i5', event: { kind: 'paid' }, test: test(Verdict.CANNOT_TELL, { heldUp: true }) })
  haveIdeas(INVITED, EXPORTED, WAITING, UNTESTED, unsure)
  await mount()
  expect(screen.getAllByRole('button', { name: 'Set as goal' })).toHaveLength(1)
  expect(row('friend_invited').getByRole('button', { name: 'Set as goal' })).toBeTruthy()
})

it('is not offered to who may only look', async () => {
  haveIdeas(INVITED)
  await mount(inAcme(OrgRole.VIEWER))
  expect(screen.queryByRole('button', { name: 'Set as goal' })).toBeNull()
})

it('says to who may only look that an idea is a goal, also without a test', async () => {
  have(asGoal(UNTESTED))
  haveIdeas(UNTESTED)
  await mount(inAcme(OrgRole.VIEWER))
  expect(screen.getByRole('link', { name: 'Is a goal' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Test now' })).toBeNull()
})

it('sets the same event as a goal, named by what people do', async () => {
  haveIdeas(INVITED)
  await mount()
  have(asGoal(INVITED))
  await press('Set as goal')

  expect(goalsRPC.create).toHaveBeenCalledExactlyOnceWith(
    { displayName: 'Friend invited', event: INVITED.event },
    HEADERS,
  )
  // The button that had the focus is gone.
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'Is a goal' })
  expect(document.activeElement).toBe(link)
  expect(new URL(link.href).pathname + new URL(link.href).search).toBe('/p/p1/goals?open=g9')
  expect(screen.queryByRole('button', { name: 'Set as goal' })).toBeNull()
})

// A button that stays would set it a second time.
it.each([
  ['cannot be read again', () => Promise.reject(new ConnectError('down', Code.Unavailable))],
  ['take long to be read again', () => held().call],
])('is a goal once it is set, also where the goals %s', async (_, list) => {
  haveIdeas(INVITED)
  await mount()
  goalsRPC.list.mockImplementation(list)
  await press('Set as goal')

  expect(screen.queryByRole('button', { name: 'Set as goal' })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Is a goal' }))
})

it("gives the goal the idea's own name", async () => {
  haveIdeas(idea({ ...INVITED, displayName: 'Invited a friend' }))
  await mount()
  await press('Set as goal')
  expect(goalsRPC.create.mock.calls[0][0].displayName).toBe('Invited a friend')
})

it('is a goal whoever set it, however they wrote it, and whatever was found since', async () => {
  const stopped = idea({
    ...INVITED,
    id: 'i7',
    event: pageEvent('/pricing', '/pricing/'),
    test: test(Verdict.STOPPED_HOLDING_UP, { comparison: SHARES }),
  })
  haveIdeas(stopped)
  have(PRICING)
  await mount()
  expect(screen.getByText('Stopped holding up')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Is a goal' })).toBeTruthy()
})

it('takes the place of one of three goals, in one write', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  await mount()
  expect(button('Set as goal').getAttribute('aria-expanded')).toBe('false')
  await press('Set as goal')
  expect(goalsRPC.create).not.toHaveBeenCalled()
  expect(button('Set as goal').getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('Replace one of your 3 goals:')).toBeTruthy()

  await press('Call us')
  expect(goalsRPC.update).not.toHaveBeenCalled()
  have(PRICING, asGoal(INVITED, 'g2'), PAID)
  await press('Replace Call us?')

  expect(goalsRPC.update).toHaveBeenCalledExactlyOnceWith(
    { id: 'g2', etag: '4', displayName: 'Friend invited', event: INVITED.event },
    HEADERS,
  )
  expect(screen.queryByText('Replace one of your 3 goals:')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Is a goal' }))
})

// The server names an idea's goal by its id, which the goal keeps when another event takes its place.
it('no longer calls the one that gave way a goal', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED, idea({ ...INVITED, id: 'i7', event: CALL.event, goalId: 'g2' }))
  await mount()
  expect(row('Book a call').getByRole('link', { name: 'Is a goal' })).toBeTruthy()

  await press('Set as goal')
  await press('Call us')
  have(PRICING, asGoal(INVITED, 'g2'), PAID)
  await press('Replace Call us?')
  expect(row('friend_invited').getByRole('link', { name: 'Is a goal' })).toBeTruthy()
  expect(row('Book a call').queryByRole('link', { name: 'Is a goal' })).toBeNull()
})

it("goes by the server's word where the goals can't be read", async () => {
  goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  haveIdeas(idea({ ...INVITED, goalId: 'g9' }), idea({ ...INVITED, id: 'i7', event: { kind: 'playlist_shared' } }))
  await mount()
  const link = row('friend_invited').getByRole<HTMLAnchorElement>('link', { name: 'Is a goal' })
  expect(link.href).toContain('/p/p1/goals?open=g9')
  expect(row('playlist_shared').getByRole('button', { name: 'Set as goal' })).toBeTruthy()
})

it('asks about one goal at a time, and can be left alone', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  await mount()
  await press('Set as goal')
  await press('Call us')
  await press('Paid')
  expect(button('Call us')).toBeTruthy()
  expect(button('Replace Paid?')).toBeTruthy()

  await press('Set as goal')
  expect(screen.queryByText('Replace one of your 3 goals:')).toBeNull()
  expect(goalsRPC.update).not.toHaveBeenCalled()
})

// Or what somebody else has just made of it would go, which nobody was asked about.
it('replaces the goal that it asked about, and no other one that this has become', async () => {
  const said = vi.spyOn(toast, 'error').mockReturnValue('')
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  const store = await mount()
  await press('Set as goal')
  await press('Call us')
  have(PRICING, goal({ ...CALL, etag: '5', event: pageEvent('/contact') }), PAID)
  await act(async () => store.set(loadGoalsAtom))
  goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))
  await press('Replace Call us?')

  expect(goalsRPC.update.mock.calls[0][0]).toMatchObject({ id: 'g2', etag: '4' })
  expect(said.mock.calls.map(([text]) => text)).toEqual(['This goal changed since you opened it.'])

  // It asks again, about the goal as it is now.
  await press('Call us')
  await press('Replace Call us?')
  expect(goalsRPC.update.mock.calls[1][0]).toMatchObject({ id: 'g2', etag: '5' })
})

// Its words would stay beside the goal's name.
it('takes its question back on a page that a browser has translated', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  await mount()
  await press('Set as goal')
  await press('Call us')
  translatePage(document.body)
  await press('Paid')
  expect(button('Call us')).toBeTruthy()
  expect(button('Replace Paid?')).toBeTruthy()
})

it('stops asking once the pointer or the focus has left the goals', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  await mount()
  await press('Set as goal')
  await press('Call us')
  fireEvent.mouseLeave(screen.getByText('Replace one of your 3 goals:').parentElement as HTMLElement)
  expect(button('Call us')).toBeTruthy()

  await press('Call us')
  fireEvent.blur(button('Replace Call us?'), { relatedTarget: button('Paid') })
  expect(button('Replace Call us?')).toBeTruthy()
  fireEvent.blur(button('Replace Call us?'), { relatedTarget: button('Set as goal') })
  expect(button('Call us')).toBeTruthy()
})

it('says which goal it replaces until that is done', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  goalsRPC.update.mockReturnValue(held().call)
  await mount()
  await press('Set as goal')
  tap(button('Call us'))
  tap(button('Replace Call us?'))

  expect(goalsRPC.update).toHaveBeenCalledOnce()
  expect(button('Replace Call us?')).toBeTruthy()
})

// A finger doesn't leave them as a mouse does.
it('stops asking once something else is tapped, and asks about the next goal at once', async () => {
  have(PRICING, CALL, PAID)
  haveIdeas(INVITED)
  await mount()
  await press('Set as goal')
  tap(button('Call us'))
  tap(button('Paid'))
  expect(button('Replace Paid?')).toBeTruthy()

  tap(screen.getByRole('heading', { name: 'Ideas' }))
  expect(button('Paid')).toBeTruthy()
  expect(goalsRPC.update).not.toHaveBeenCalled()
})

// Somebody else has set the third one meanwhile.
it('says why it was refused, and goes on from the goals there are now', async () => {
  const said = vi.spyOn(toast, 'error').mockReturnValue('')
  have(PRICING, CALL)
  haveIdeas(INVITED)
  await mount()
  goalsRPC.create.mockRejectedValue(refusedBecause('GOAL_LIMIT_REACHED', Code.FailedPrecondition))
  have(PRICING, CALL, PAID)
  await press('Set as goal')

  expect(said.mock.calls[0][0]).toBe('A project can have at most 3 goals.')
  await press('Set as goal')
  expect(button('Paid')).toBeTruthy()
})

it('stays as it was when the server is down', async () => {
  vi.spyOn(toast, 'error').mockReturnValue('')
  haveIdeas(INVITED)
  await mount()
  goalsRPC.create.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  await press('Set as goal')
  expect(button('Set as goal').getAttribute('aria-disabled')).not.toBe('true')
})
