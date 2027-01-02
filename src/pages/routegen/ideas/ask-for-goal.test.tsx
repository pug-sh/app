import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { CreateResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { ideaHref } from '@/lib/goal-link'
import { buttonEvent } from '@/test/goal-events'
import { CALL, globex, goal, HEADERS, have, held, inAcme, suggest } from '@/test/goals'
import { goalsRPC, trackFeature } from '@/test/goals-rpc'
import {
  at,
  chosen,
  haveEvents,
  haveIdeas,
  haveSearches,
  haveVisitors,
  large,
  mount,
  search,
  settle,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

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

const WHAT = 'What do you want more of?'
const LEADS_TO_START = 'What do you think leads to “Start free”?'
const START = { displayName: 'Start free', event: buttonEvent('Start free'), looksLikeGoal: true }
// Goals suggests what people do most as well.
const MENU = { displayName: 'Menu', event: buttonEvent('Menu') }
const STARTED = goal({ id: 'g7', displayName: 'Start free', event: START.event })

// One more than there is room for.
const NAMES = ['Start free', 'Book a call', 'Signup', '/pricing', 'Apply', 'Contact us']
const LIKELY = NAMES.map(name => ({ displayName: name, event: buttonEvent(name), looksLikeGoal: true }))

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const offered = () =>
  within(screen.getByRole('group', { name: WHAT }))
    .getAllByRole('button')
    .map(({ textContent }) => textContent)
const openWith = (event: EventFilter) => {
  const { pathname, hash } = new URL(ideaHref(event), window.location.origin)
  window.history.replaceState(null, '', `/p/p1${pathname}${hash}`)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveIdeas()
  haveEvents('page_view', 'click')
  haveVisitors(12, 4000)
  suggest(START, MENU)
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, { goal: STARTED }))
})

it('asks by what looks like a goal, and says why', async () => {
  suggest(...LIKELY, MENU)
  await mount()
  expect(large().textContent).toBe(WHAT)
  expect(offered()).toEqual(NAMES.slice(0, 5))
  expect(screen.getByText(/^Nearly all visitors come without cookies, so Pug can't tell who comes back/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'How consent works' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'set a goal' }).getAttribute('href')).toBe('/p/p1/goals')
  expect(screen.queryByText(/What do you think/)).toBeNull()
  // They are the project's own words.
  expect(screen.getByText('Book a call').closest('[translate="no"]')).toBeTruthy()
})

it('sets a goal in one press, and goes on with it', async () => {
  await mount()
  have(STARTED)
  await press('Start free')

  const { displayName, event } = START
  expect(goalsRPC.create).toHaveBeenCalledExactlyOnceWith({ displayName, event }, HEADERS)
  expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
    featureId: 'goals.suggestion',
    featureName: 'Add a suggested goal',
  })
  expect(chosen()).toBe('Start free')
  expect(large().textContent).toBe(LEADS_TO_START)
  expect(document.activeElement).toBe(large())
})

it('takes a double click for one, and waits for the answer', async () => {
  const added = held()
  goalsRPC.create.mockReturnValue(added.call)
  await mount()
  await act(async () => fireEvent.click(button('Start free'), { detail: 1 }))
  await act(async () => fireEvent.click(button('Start free'), { detail: 2 }))
  expect(goalsRPC.create).toHaveBeenCalledOnce()
  expect(large().textContent).toBe(WHAT)
  expect(button('Start free').getAttribute('aria-disabled')).toBe('true')
})

it('changes nothing in another project that was opened by then', async () => {
  const added = held()
  goalsRPC.create.mockReturnValue(added.call)
  const store = await mount()
  await press('Start free')
  await act(async () => store.set(activeProjectAtom, globex))
  await added.land(create(CreateResponseSchema, { goal: STARTED }))
  expect(localStorage.getItem('pug:ideas::p2')).toBeNull()
})

it('says that it could not be set, and stays', async () => {
  const said = vi.spyOn(toast, 'error').mockReturnValue('')
  goalsRPC.create.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  await mount()
  await press('Start free')
  expect(said).toHaveBeenCalledOnce()
  expect(large().textContent).toBe(WHAT)
  expect(button('Start free').getAttribute('aria-disabled')).not.toBe('true')
})

it('holds the place of the names until they are there', async () => {
  const suggested = held()
  goalsRPC.suggest.mockReturnValue(suggested.call)
  await mount()
  expect(large().textContent).toBe(WHAT)
  expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
  expect(screen.queryByRole('link', { name: 'Set a goal' })).toBeNull()
})

it.each([
  ['nothing looks like one', () => suggest(MENU)],
  ['nobody did anything', () => suggest()],
  ['the server cannot say', () => goalsRPC.suggest.mockRejectedValue(new ConnectError('slow', Code.DeadlineExceeded))],
])('leads to Goals where %s', async (_, answers) => {
  answers()
  await mount()
  expect(large().textContent).toBe(WHAT)
  expect(screen.queryByRole('group')).toBeNull()
  expect(screen.getByRole('link', { name: 'Set a goal' }).getAttribute('href')).toBe('/p/p1/goals')
})

// A chart led here with it.
it('goes on with the event that the page was opened with', async () => {
  // Without the goal in its answer, which an older server leaves out.
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
  openWith(buttonEvent('Apply'))
  await mount()
  expect(large().textContent).toBe(WHAT)

  have(STARTED)
  await press('Start free')
  expect(large().textContent).toBe(LEADS_TO_START)
  expect(button('Apply')).toBeTruthy()
})

// Nothing leads to itself, and it would only take the place of another.
it('leaves out what the page was opened with', async () => {
  suggest(...LIKELY)
  openWith(START.event)
  await mount()
  expect(offered()).toEqual(NAMES.slice(1))
})

it('asks for another goal where the only one is what the idea is about', async () => {
  have(CALL)
  suggest({ displayName: 'Book a call', event: CALL.event, looksLikeGoal: true }, START)
  openWith(buttonEvent('Book a call'))
  await mount()
  expect(large().textContent).toBe(WHAT)
  expect(offered()).toEqual(['Start free'])

  have(CALL, STARTED)
  await press('Start free')
  expect(chosen()).toBe('Start free')
  expect(large().textContent).toBe(LEADS_TO_START)
})

// The project may have some, so a first one isn't what it lacks.
describe('where the goals could not be read', () => {
  const FAILED = "Couldn't load the goals"
  beforeEach(() => void goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable)))
  // The page asks for the next things once it has the goals.
  const retry = async () => {
    await press('Retry')
    await settle()
  }

  it('says so, and asks for none', async () => {
    await mount()
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(screen.queryByText('Loading')).toBeNull()
    expect(goalsRPC.suggest).not.toHaveBeenCalled()
  })

  it('asks for them again, and opens as it would have with them', async () => {
    openWith(buttonEvent('Book a call'))
    await mount()
    have(CALL, STARTED)
    await retry()
    // What the new idea is about can't be its own result.
    expect(chosen()).toBe('Start free')
    expect(large().textContent).toBe(LEADS_TO_START)
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(ideasRPC.list).toHaveBeenCalledOnce()
  })

  it('asks for a first one after all where there is none', async () => {
    await mount()
    have()
    await retry()
    expect(large().textContent).toBe(WHAT)
    expect(offered()).toEqual(['Start free'])
  })

  it('can be tried again where that fails too', async () => {
    await mount()
    await retry()
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(button('Retry').getAttribute('aria-disabled')).not.toBe('true')
    expect(goalsRPC.list).toHaveBeenCalledTimes(2)
  })

  // Without the goals the page is empty, which it isn't without what pug found.
  it('says that first where nobody knows what Pug found either, and asks for both', async () => {
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount()
    expect(screen.getByText(FAILED)).toBeTruthy()

    have(CALL)
    haveSearches()
    await retry()
    expect(chosen()).toBe('Call us')
    expect(screen.queryByText("Couldn't load what Pug found")).toBeNull()
  })

  it('says only that there are no ideas to who may only look', async () => {
    haveSearches(search({ arrivalCount: 40n, cookielessCount: 9000n, countingStartTime: at('2025-02-01') }))
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText('No ideas yet.')).toBeTruthy()
    expect(screen.queryByText(FAILED)).toBeNull()
  })
})

it('marks all of its text', async () => {
  speakTestLanguage()
  await mount()
  expect(unmarkedTexts()).toEqual([])

  cleanup()
  suggest()
  await mount()
  expect(unmarkedTexts()).toEqual([])
})
