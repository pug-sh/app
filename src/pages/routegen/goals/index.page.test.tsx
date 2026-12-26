import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen } from '@testing-library/react'
import type { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  CreateResponseSchema,
  DeleteResponseSchema,
  type Goal,
  GoalView,
  UpdateResponseSchema,
} from '@/api/genproto/shared/goals/v1/goals_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { buttonEvent, screenEvent } from '@/test/goal-events'
import {
  answer,
  CALL,
  counts,
  globex,
  goal,
  HEADERS,
  have,
  held,
  inAcme,
  mount,
  PAID,
  PRICING,
  suggest,
  uncounted,
} from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { createGoalAtom, deleteGoalAtom, loadGoalNamesAtom, loadGoalsAtom, updateGoalAtom } from './goals.atoms'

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

// Each goal has a body of its own, since what its count needs said comes on a line below.
const row = (name: string) => screen.getByText(name).closest('tbody') as HTMLElement
const cells = (name: string) => [...row(name).querySelectorAll('td')].slice(0, 4).map(cell => cell.textContent)

beforeEach(() => {
  vi.resetAllMocks()
  suggest()
})

describe('the list', () => {
  it('says what each goal is, and how many reached it after they arrived', async () => {
    have(PRICING, CALL, PAID)
    await mount()

    expect(await screen.findByText('33 visitors')).toBeTruthy()
    expect(cells('Pricing')).toEqual(['Pricing', 'Page', '/pricing', '33 visitors'])
    expect(cells('Call us')).toEqual(['Call us', 'Button', 'Book a call', '16 visitors'])
    expect(cells('Paid')).toEqual([
      'Paid',
      'Event',
      'signup, plan not equals free, country in India, Nepal',
      '1 visitor',
    ])
    expect(screen.getByText('3 of 3')).toBeTruthy()
  })

  it("draws an emoji in a name or a button's text as the app's own", async () => {
    const [call, start] = ['Call us', 'Start free'].map(text => `${String.fromCodePoint(0x1f680)} ${text}`)
    have(goal({ ...CALL, displayName: call, event: buttonEvent(call) }))
    suggest({ displayName: start, event: buttonEvent(start) })
    await mount()
    await screen.findByRole('button', { name: /^Add .* Start free/ })

    const beside = [...document.querySelectorAll('img[src="/twemoji/1f680.svg"]')].map(img => img.parentElement)
    expect(beside.map(text => text?.textContent?.trim()).toSorted()).toEqual(['Call us', 'Call us', 'Start free'])
  })

  // A page translator would make them words that nobody here has seen.
  it("keeps the project's own words as they are", async () => {
    have(PRICING)
    suggest({ displayName: 'Book a call', event: CALL.event })
    await mount()

    for (const words of ['Pricing', '/pricing', 'Book a call']) {
      expect((await screen.findByText(words)).closest('[translate="no"]')).toBeTruthy()
    }
  })

  it('says from the start what goals are, and which notes count them', async () => {
    goalsRPC.list.mockReturnValue(held().call)
    await mount()

    expect(screen.getByRole('heading', { name: 'Goals' })).toBeTruthy()
    expect(
      screen.getByText(
        'What you want visitors to do after they arrive. Notes about a surge on your site or new content in your app say how many of them did it.',
      ),
    ).toBeTruthy()
  })

  it('never says there are none before the answer', async () => {
    const list = held()
    goalsRPC.list.mockReturnValue(list.call)
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText(/No goals yet/)).toBeNull()

    await list.land(answer([]))

    expect(screen.getByText(/No goals yet/)).toBeTruthy()
    expect(screen.queryByText('Loading')).toBeNull()
    expect(screen.getByText('0 of 3')).toBeTruthy()
  })

  // Counting reads a month of events, and names don't.
  it('shows the names while their visitors are being counted', async () => {
    const counted = held()
    goalsRPC.list.mockResolvedValueOnce(uncounted([PRICING])).mockReturnValueOnce(counted.call)
    await mount()

    expect(await screen.findByText('Pricing')).toBeTruthy()
    expect(cells('Pricing').at(3)).toBe('')
    expect(goalsRPC.list.mock.calls).toEqual([
      [{ view: GoalView.BASIC }, HEADERS],
      [{ view: GoalView.FULL }, HEADERS],
    ])

    await counted.land(answer([PRICING]))
    expect(cells('Pricing').at(3)).toBe('33 visitors')
  })

  it('has nothing to count without goals', async () => {
    have()
    await mount()

    const none = "No goals yet. Until there is one, notes about a surge go by Pug's own guess at what a next step is."
    expect(await screen.findByText(none)).toBeTruthy()
    expect(goalsRPC.list).toHaveBeenCalledExactlyOnceWith({ view: GoalView.BASIC }, HEADERS)
  })

  it.each([
    ['the answer has no count', () => Promise.resolve(uncounted([PRICING]))],
    ['counting fails', () => Promise.reject(new ConnectError('too slow', Code.DeadlineExceeded))],
  ])("says it couldn't count, and never 0, when %s", async (_, count) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.list.mockResolvedValueOnce(uncounted([PRICING])).mockImplementation(count)
    await mount()

    expect(await screen.findByText("Couldn't count it just now")).toBeTruthy()
    expect(row('Pricing').textContent).not.toMatch(/\d/)
  })

  it('says 0 when nobody did it', async () => {
    have(goal({ ...PRICING, counts: counts(0n) }))
    await mount()

    expect(await screen.findByText('0 visitors')).toBeTruthy()
    expect(row('Pricing').querySelectorAll('tr')).toHaveLength(1)
  })
})

describe('a goal that people did, and nobody after they arrived', () => {
  const HOME = goal({ id: 'g4', displayName: 'Home', event: screenEvent('Home') })

  it.each([
    [
      39n,
      PAID,
      "39 people did this, but Pug saw none of them arrive in the day before, so notes about a surge can't count it. Pick the page, screen or button before it.",
    ],
    [
      1n,
      CALL,
      "1 person did this, but Pug didn't see them arrive in the day before, so notes about a surge can't count it. Pick the page, screen or button before it.",
    ],
    [
      50n,
      PRICING,
      '50 people opened this page, but all of them landed on it. Notes only count people who get there from another page.',
    ],
    [
      1n,
      PRICING,
      '1 person opened this page, but landed on it. Notes only count people who get there from another page.',
    ],
    // The first screen of the day is how somebody arrives in an app.
    [
      20n,
      HOME,
      '20 people opened this screen, but all of them landed on it. Only people who get there from another screen count.',
    ],
    [1n, HOME, '1 person opened this screen, but landed on it. Only people who get there from another screen count.'],
  ])('says why %s of them count as nobody', async (did, each, sentence) => {
    have(goal({ ...each, counts: counts(did, 0n) }))
    await mount()

    expect(await screen.findByText(sentence)).toBeTruthy()
    expect(cells(each.displayName).at(3)).toBe('–')
  })
})

// The menu leads here whatever the server knows, so the page never stays blank.
it('says so on a server without goals, and offers nothing to press', async () => {
  goalsRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
  await mount()

  expect(screen.getByRole('heading', { name: 'Goals' })).toBeTruthy()
  expect(screen.getByText("This Pug server doesn't have goals yet.")).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryAllByRole('button')).toEqual([])
  expect(goalsRPC.suggest).not.toHaveBeenCalled()
})

describe('goals that could not be read', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('offers to ask again', async () => {
    goalsRPC.list.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await mount()
    expect(screen.getByText("Couldn't load the goals")).toBeTruthy()
    expect(screen.queryByText(/No goals yet/)).toBeNull()
    // Nor anything that looks as if they were still on their way.
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Retry'])

    have(PRICING)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))

    expect(await screen.findByText('33 visitors')).toBeTruthy()
    expect(screen.queryByText("Couldn't load the goals")).toBeNull()
  })

  it('leaves the ones on screen when asking again fails', async () => {
    have(PRICING)
    const store = await mount()
    expect(await screen.findByText('33 visitors')).toBeTruthy()

    goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await act(async () => store.set(loadGoalsAtom))

    expect(screen.getByText('33 visitors')).toBeTruthy()
    expect(screen.getByText("Couldn't load the goals")).toBeTruthy()
  })
})

// The Notes page reads them so, and shows neither a count nor a failure.
describe('goals that another page read by name only', () => {
  const openAfter = async () => {
    const store = inAcme()
    await store.set(loadGoalNamesAtom)
    goalsRPC.list.mockReturnValue(held().call)
    await mount(store)
  }

  it('are still to be counted', async () => {
    have(PRICING)
    await openAfter()

    expect(cells('Pricing')).toEqual(['Pricing', 'Page', '/pricing', ''])
    expect(row('Pricing').querySelector('[data-slot="skeleton"]')).toBeTruthy()
  })

  it('are still to be read when that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await openAfter()

    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText("Couldn't load the goals")).toBeNull()
  })
})

// Asked again after every write, and a new name changes no count.
it('keeps a count on screen while it is counted again', async () => {
  have(PRICING)
  const store = await mount()
  expect(await screen.findByText('33 visitors')).toBeTruthy()

  const renamed = goal({ ...PRICING, displayName: 'Plans', etag: '2' })
  const counted = held()
  goalsRPC.list.mockResolvedValueOnce(uncounted([renamed])).mockReturnValueOnce(counted.call)
  await act(async () => store.set(loadGoalsAtom))
  expect(cells('Plans').at(3)).toBe('33 visitors')

  await counted.land(answer([goal({ ...renamed, counts: counts(51n, 34n) })]))
  expect(cells('Plans').at(3)).toBe('34 visitors')
})

it('never keeps the count of what a goal was before it changed', async () => {
  have(PRICING)
  const store = await mount()
  expect(await screen.findByText('33 visitors')).toBeTruthy()

  goalsRPC.list
    .mockResolvedValueOnce(uncounted([goal({ ...PRICING, etag: '2', event: CALL.event })]))
    .mockReturnValueOnce(held().call)
  await act(async () => store.set(loadGoalsAtom))

  expect(cells('Pricing')).toEqual(['Pricing', 'Button', 'Book a call', ''])
})

// Reading them again can fail, or take long. So the list itself doesn't answer any more here.
describe('a goal that was just written', () => {
  const event = CALL.event as NonNullable<Goal['event']>
  const answers = (stored: Goal) => ({ goal: { ...stored, counts: undefined } })
  const write = async (send: (store: ReturnType<typeof createStore>) => Promise<unknown>) => {
    have(PRICING)
    const store = await mount()
    expect(await screen.findByText('33 visitors')).toBeTruthy()
    goalsRPC.list.mockReturnValue(held().call)
    await act(async () => void send(store))
    return store
  }

  it('is in the list, and still to be counted', async () => {
    goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, answers(CALL)))
    await write(store => store.set(createGoalAtom, { displayName: 'Call us', event }))

    expect(cells('Pricing').at(3)).toBe('33 visitors')
    expect(cells('Call us')).toEqual(['Call us', 'Button', 'Book a call', ''])
    expect(row('Call us').querySelector('[data-slot="skeleton"]')).toBeTruthy()
  })

  it('has its new name, and the count that this leaves as it was', async () => {
    const plans = goal({ ...PRICING, displayName: 'Plans', etag: '2' })
    goalsRPC.update.mockResolvedValue(create(UpdateResponseSchema, answers(plans)))
    await write(store => store.set(updateGoalAtom, PRICING, { displayName: 'Plans' }))
    expect(cells('Plans')).toEqual(['Plans', 'Page', '/pricing', '33 visitors'])
  })

  it('has its new event, and not the count of the one before', async () => {
    const changed = goal({ ...PRICING, event, etag: '2' })
    goalsRPC.update.mockResolvedValue(create(UpdateResponseSchema, answers(changed)))
    await write(store => store.set(updateGoalAtom, PRICING, { event }))
    expect(cells('Pricing')).toEqual(['Pricing', 'Button', 'Book a call', ''])
  })

  it('is gone when it was removed', async () => {
    goalsRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await write(store => store.set(deleteGoalAtom, PRICING))
    expect(screen.queryByText('Pricing')).toBeNull()
  })

  it('stands there once, also where the list had it before its own answer came', async () => {
    const written = held()
    goalsRPC.create.mockReturnValue(written.call)
    const store = await write(each => each.set(createGoalAtom, { displayName: 'Call us', event }))
    have(PRICING, CALL)
    await act(async () => store.set(loadGoalsAtom))
    goalsRPC.list.mockReturnValue(held().call)

    await written.land(create(CreateResponseSchema, answers(CALL)))
    expect(screen.getAllByText('Call us')).toHaveLength(1)
  })

  it('stays out of a project that was opened before its answer came', async () => {
    const written = held()
    goalsRPC.create.mockReturnValue(written.call)
    const store = await write(each => each.set(createGoalAtom, { displayName: 'Call us', event }))
    have(PAID)
    await act(async () => store.set(activeProjectAtom, globex))
    expect(await screen.findByText('1 visitor')).toBeTruthy()

    await written.land(create(CreateResponseSchema, answers(CALL)))
    expect(screen.queryByText('Call us')).toBeNull()
  })
})

describe('another project', () => {
  it("shows none of the last project's goals while its own are on their way", async () => {
    have(PRICING)
    const store = await mount()
    expect(await screen.findByText('Pricing')).toBeTruthy()

    const next = held()
    goalsRPC.list.mockReturnValue(next.call)
    await act(async () => store.set(activeProjectAtom, globex))
    expect(screen.queryByText('Pricing')).toBeNull()
    expect(screen.getByText('Loading')).toBeTruthy()

    await next.land(answer([CALL]))
    expect(screen.getByText('Call us')).toBeTruthy()
    expect(goalsRPC.list).toHaveBeenLastCalledWith(expect.anything(), { headers: { 'x-project-id': 'p2' } })
  })

  it.each([
    ['names', 0],
    ['counts', 1],
  ])("isn't given the last project's %s when they land late", async (_, before) => {
    const late = held()
    if (before) goalsRPC.list.mockResolvedValueOnce(uncounted([PRICING]))
    goalsRPC.list.mockReturnValueOnce(late.call)
    const store = await mount()
    have(CALL)
    await act(async () => store.set(activeProjectAtom, globex))
    expect(await screen.findByText('16 visitors')).toBeTruthy()

    await late.land(answer([PRICING]))

    expect(screen.queryByText('Pricing')).toBeNull()
    expect(screen.getByText('16 visitors')).toBeTruthy()
  })
})

it('is read, not changed, by a viewer', async () => {
  have(PRICING)
  await mount(inAcme(OrgRole.VIEWER))

  expect(await screen.findByText('33 visitors')).toBeTruthy()
  // Its name opens it.
  expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Pricing'])
  // How many there may be only matters to who can add one.
  expect(screen.queryByText('1 of 3')).toBeNull()
  expect(goalsRPC.suggest).not.toHaveBeenCalled()
  expect(insightsRPC.getFilterSchema).not.toHaveBeenCalled()
})

// On paper there is nothing to press.
it('prints the goals without what sets one', async () => {
  have(PRICING)
  suggest({ displayName: 'Book a call', event: CALL.event })
  await mount()

  for (const name of ['New goal', /^Add Book a call/]) {
    expect((await screen.findByRole('button', { name })).closest('[class*="print:hidden"]')).toBeTruthy()
  }
})

it('marks its own text', async () => {
  speakTestLanguage()
  have(goal({ ...PRICING, counts: counts(50n, 0n) }), goal({ ...PAID, counts: undefined }))
  suggest({ displayName: 'Book a call', event: CALL.event, counts: counts(16n) })
  await mount()

  expect(await screen.findByText(wide("Couldn't count it just now"))).toBeTruthy()
  expect(await screen.findByText('Book a call')).toBeTruthy()
  // What is left are the project's own words, in the labels of the buttons.
  expect(unmarkedTexts()).toEqual(['Pricing', 'Paid', 'Book a call'])
})
