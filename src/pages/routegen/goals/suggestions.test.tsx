import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { CreateResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { buttonEvent, pageEvent } from '@/test/goal-events'
import { CALL, counts, goal, HEADERS, have, held, mount, PAID, PRICING, suggest, uncounted } from '@/test/goals'
import { goalsRPC, trackFeature } from '@/test/goals-rpc'
import { refusedBecause } from '@/test/rpc-errors'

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

const HEADING = 'Suggested, with their visitors in the last 30 days'

const suggestion = (displayName: string, event = buttonEvent(displayName), after = 9n) => ({
  displayName,
  event,
  counts: counts(after + 1n, after),
})
// Named by what a press on it does.
const offered = () => screen.queryAllByRole('button', { name: /^Add / }).map(each => each.getAttribute('aria-label'))
const offers = (...labels: string[]) => waitFor(() => expect(offered()).toEqual(labels))
const press = (name: RegExp) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.resetAllMocks()
  have()
})

it('sets a goal in one press, by the name and the event it came with', async () => {
  const signup = create(EventFilterSchema, { kind: 'signup' })
  suggest(suggestion('Signup', signup, 41n), suggestion('Book a call', CALL.event, 1n))
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
  await mount()
  await offers('Add Signup as a goal, 41 visitors', 'Add Book a call as a goal, 1 visitor')

  have(goal({ id: 'g4', displayName: 'Signup', etag: '1', event: signup, counts: counts(42n, 41n) }))
  await press(/^Add Signup/)

  expect(goalsRPC.create).toHaveBeenCalledExactlyOnceWith({ displayName: 'Signup', event: signup }, HEADERS)
  expect(await screen.findByText('41 visitors')).toBeTruthy()
  // It has just been set, whatever the last answer still says.
  expect(offered()).toEqual(['Add Book a call as a goal, 1 visitor'])
  expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
    featureId: 'goals.suggestion',
    featureName: 'Add a suggested goal',
  })
})

it('says what each one is, and how many did it', async () => {
  suggest(
    suggestion('Signup', create(EventFilterSchema, { kind: 'signup' }), 1180n),
    suggestion('Prices', pageEvent('/pricing', '/pricing/'), 33n),
  )
  await mount()

  await offers('Add Signup as a goal, 1,180 visitors', 'Add Prices as a goal, 33 visitors')
  expect(screen.getAllByRole('button', { name: /^Add / }).map(each => each.textContent)).toEqual([
    'SignupEvent1,180',
    'PricesPage33',
  ])
})

it('offers five at most, in the order they came', async () => {
  suggest(...['a', 'b', 'c', 'd', 'e', 'f'].map(name => suggestion(name)))
  await mount()

  await offers(...['a', 'b', 'c', 'd', 'e'].map(name => `Add ${name} as a goal, 9 visitors`))
})

// They come last, and a press on one sets it, so nothing may move under the pointer.
it('holds their room from the start', async () => {
  const goals = held()
  goalsRPC.list.mockReturnValue(goals.call)
  goalsRPC.suggest.mockReturnValue(held().call)
  await mount()
  expect(screen.getByText(HEADING)).toBeTruthy()
  // They would be asked for on the next turn.
  await act(() => new Promise(done => setTimeout(done)))
  expect(goalsRPC.suggest).not.toHaveBeenCalled()

  await goals.land(uncounted([PRICING]))
  await waitFor(() => expect(goalsRPC.suggest).toHaveBeenCalledOnce())
  expect(screen.getByText(HEADING)).toBeTruthy()
  expect(offered()).toEqual([])
})

it('offers none where the project has every goal it can have', async () => {
  have(PRICING, CALL, PAID)
  suggest(suggestion('Start free'))
  await mount()

  expect(await screen.findByText('33 visitors')).toBeTruthy()
  expect(offered()).toEqual([])
  expect(screen.queryByText(HEADING)).toBeNull()
  expect(screen.queryByRole('button', { name: 'New goal' })).toBeNull()
  expect(goalsRPC.suggest).not.toHaveBeenCalled()
})

it('says nothing about suggestions where there are none', async () => {
  suggest()
  await mount()

  await waitFor(() => expect(goalsRPC.suggest).toHaveBeenCalled())
  await waitFor(() => expect(screen.queryByText(HEADING)).toBeNull())
  expect(screen.getByRole('button', { name: 'New goal' })).toBeTruthy()
})

it('leaves New goal where suggestions fail', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  goalsRPC.suggest.mockRejectedValue(new ConnectError('too slow', Code.DeadlineExceeded))
  await mount()

  await waitFor(() => expect(goalsRPC.suggest).toHaveBeenCalled())
  await waitFor(() => expect(screen.queryByText(HEADING)).toBeNull())
  expect(screen.getByRole('button', { name: 'New goal' })).toBeTruthy()
})

it('sets one at a time', async () => {
  const save = held()
  suggest(suggestion('Start free'), suggestion('Book a call'))
  goalsRPC.create.mockReturnValue(save.call)
  await mount()
  await offers('Add Start free as a goal, 9 visitors', 'Add Book a call as a goal, 9 visitors')

  await press(/^Add Start free/)
  await press(/^Add Start free/)
  await press(/^Add Book a call/)
  expect(goalsRPC.create).toHaveBeenCalledOnce()

  await save.land(create(CreateResponseSchema, {}))
  await press(/^Add Book a call/)
  expect(goalsRPC.create).toHaveBeenCalledTimes(2)
})

// By the second click the first suggestion is gone, and the next one is under the pointer.
it('sets one goal on a double click', async () => {
  suggest(suggestion('Start free'), suggestion('Book a call'))
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
  await mount()
  await offers('Add Start free as a goal, 9 visitors', 'Add Book a call as a goal, 9 visitors')
  have(goal({ id: 'g5', displayName: 'Start free', etag: '1', event: buttonEvent('Start free') }))

  await press(/^Add Start free/)
  await offers('Add Book a call as a goal, 9 visitors')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Add Book a call/ }), { detail: 2 }))

  expect(goalsRPC.create).toHaveBeenCalledOnce()
})

it('says why one was refused, and reads the goals again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const shown = vi.spyOn(toast, 'error').mockImplementation(() => '')
  suggest(suggestion('Pricing', buttonEvent('Pricing')))
  goalsRPC.create.mockRejectedValue(refusedBecause('GOAL_NAME_TAKEN', Code.AlreadyExists))
  await mount()
  await offers('Add Pricing as a goal, 9 visitors')
  expect(screen.queryByText('33 visitors')).toBeNull()

  // Somebody else set it meanwhile.
  have(PRICING)
  await press(/^Add Pricing/)

  expect(shown).toHaveBeenCalledExactlyOnceWith('A goal with this name already exists.')
  expect(await screen.findByText('33 visitors')).toBeTruthy()
  expect(trackFeature).not.toHaveBeenCalled()
})

// The server leaves out what is a goal already, so its last answer can't offer a removed one again.
it('asks again once the goals have changed', async () => {
  have(CALL)
  suggest(suggestion('Start free'))
  goalsRPC.delete.mockResolvedValue({})
  await mount()
  await offers('Add Start free as a goal, 9 visitors')
  expect(goalsRPC.suggest).toHaveBeenCalledExactlyOnceWith({}, expect.objectContaining(HEADERS))

  have()
  suggest(suggestion('Start free'), suggestion('Book a call'))
  await press(/^Remove Call us/)
  await press(/^Remove\?/)

  await waitFor(() => expect(offered()).toHaveLength(2))
})
