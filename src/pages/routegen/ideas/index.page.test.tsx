import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { pageEvent } from '@/test/goal-events'
import { answer, CALL, globex, goal, HEADERS, have, held, inAcme, PRICING } from '@/test/goals'
import { goalsRPC, trackFeature } from '@/test/goals-rpc'
import {
  choices,
  chosen,
  comparison,
  EXPORTED,
  haveEvents,
  haveIdeas,
  INVITED,
  idea,
  ideasAnswer,
  large,
  mount,
  namesIn,
  reaching,
  shown,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { loadIdeasAtom } from './ideas.atoms'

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

const TO_CALL = reaching(CALL.event as NonNullable<typeof CALL.event>)
const READ = idea({
  id: 'i6',
  displayName: 'Read the prices',
  event: pageEvent('/pricing', '/pricing/'),
  outcome: TO_CALL,
  test: test(Verdict.NO_DIFFERENCE, {
    comparison: comparison({ didCount: 30n, reachedShare: 0.066, othersReachedShare: 0.06, restReachedShare: 0.05 }),
  }),
})
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveEvents()
})
afterEach(() => void vi.useRealTimers())

it('has one thing to try, and beside it what else there is', async () => {
  haveIdeas(WAITING, EXPORTED, INVITED)
  await mount()
  expect(screen.getByRole('heading', { level: 1, name: 'Ideas' })).toBeTruthy()
  expect(screen.getByText('What to try next, from what people do here')).toBeTruthy()
  expect(large().textContent).toBe('Friend invited')
  expect(namesIn('Not worth pushing')).toEqual(['Report exported'])
  expect(namesIn("Can't say yet")).toEqual(['Theme changed'])
})

// Below the lists nobody who has one would find it, on a phone least of all.
describe('the way to an idea of your own', () => {
  const TEST_IT = 'Let Pug test it'
  const FOR_RETURN = 'Have an idea what brings people back?'
  const QUESTION = 'What do you think brings people back?'
  const buttons = () => screen.getAllByRole('button').map(({ textContent }) => textContent)

  it('stands over everything that was found, and leads to the form', async () => {
    haveIdeas(INVITED, EXPORTED)
    await mount()
    expect(buttons().slice(0, 2)).toEqual(['People coming back', TEST_IT])
    await press(TEST_IT)
    expect(large().textContent).toBe(QUESTION)
  })

  it('is about what somebody wants more of', async () => {
    have(CALL)
    haveIdeas(INVITED, READ)
    await mount()
    expect(screen.getByRole('button', { name: TEST_IT, description: FOR_RETURN })).toBeTruthy()
    await press('Call us')
    const question = screen.getByRole('button', { name: TEST_IT, description: /Call us/ }).previousElementSibling
    expect(question?.textContent).toBe('Have an idea what leads to “Call us”?')
    expect(question?.querySelector('[translate="no"]')?.textContent).toBe('Call us')
    await press(TEST_IT)
    expect(large().textContent).toBe('What do you think leads to “Call us”?')
  })

  it('is about another choice too on a page that a browser has translated', async () => {
    have(CALL)
    haveIdeas(INVITED, READ)
    await mount()
    translatePage(document.body)
    await press('Call us')
    expect(screen.getByText(/^Have an idea/).textContent).toBe('Have an idea what leads to “Call us”?')
  })

  it('makes way for the form, and has the focus again after it', async () => {
    haveIdeas(INVITED)
    await mount()
    await press(TEST_IT)
    expect(screen.queryByText(FOR_RETURN)).toBeNull()
    // The one that sends the form.
    expect(buttons().filter(name => name === TEST_IT)).toHaveLength(1)

    await press('Cancel')
    expect(screen.getByText(FOR_RETURN)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: TEST_IT }))
  })

  it('is not there where the page begins with the form', async () => {
    haveIdeas()
    await mount()
    expect(large().textContent).toBe(QUESTION)
    expect(screen.queryByText(FOR_RETURN)).toBeNull()
  })

  it('is not there for who may only look', async () => {
    haveIdeas(INVITED, EXPORTED)
    await mount(inAcme(OrgRole.VIEWER))
    expect(buttons()).toEqual(['People coming back', 'How does Pug know?', 'Report exported'])
  })
})

describe('what somebody wants more of', () => {
  it('is coming back, a goal, or what else an idea is about', async () => {
    have(PRICING, CALL)
    haveIdeas(READ, idea({ ...EXPORTED, outcome: reaching({ kind: 'paid' }) }))
    await mount()
    expect(choices()).toEqual(['People coming back', 'Pricing', 'Call us', 'Paid'])
  })

  it('decides what the page shows, and is chosen again the next time', async () => {
    have(CALL)
    haveIdeas(INVITED, READ)
    shown('i1')
    const store = await mount()
    expect(chosen()).toBe('People coming back')
    await press('Call us')
    expect(chosen()).toBe('Call us')
    expect(large().textContent).toBe('Nothing stands out yet')
    expect(namesIn('Not worth pushing')).toEqual(['Read the prices'])
    // It would show that one again after a reload.
    expect(window.location.search).toBe('')
    expect(trackFeature).toHaveBeenCalledWith({ featureId: 'ideas.choose', featureName: 'Choose what to get more of' })

    cleanup()
    await mount(store)
    expect(chosen()).toBe('Call us')

    // After a reload too.
    cleanup()
    await mount()
    expect(chosen()).toBe('Call us')
  })

  // That stays there after a sign-out, and the values of an event's filters can be anything, somebody's address too.
  it('leaves nothing of an event in the browser', async () => {
    const filters = [{ property: 'to', operator: FilterOperator.EQUALS, value: 'ann@example.com' }]
    have(goal({ id: 'g9', displayName: 'Ann invited', event: { kind: 'invite_sent', filters } }))
    haveIdeas(INVITED)
    await mount()
    await press('Ann invited')
    const kept = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '')
    expect(kept).toContain('pug:ideas::p1')
    expect(kept.map(key => `${key} ${localStorage.getItem(key)}`).join()).not.toMatch(/ann|invite_sent/i)
  })

  it('has a form of its own where no idea is about it', async () => {
    have(PRICING)
    haveIdeas(INVITED)
    await mount()
    await press('Pricing')
    expect(large().textContent).toBe('What do you think leads to “Pricing”?')
    expect(screen.queryByRole('region')).toBeNull()
  })

  // A link leads to one idea, which says nothing about what somebody wants more of.
  it('follows a link to an idea, but not for the next time', async () => {
    have(CALL)
    haveIdeas(INVITED, READ)
    shown('i6', 'open')
    const store = await mount()
    expect(chosen()).toBe('Call us')
    expect(large().textContent).toBe('Read the prices')

    cleanup()
    window.history.replaceState(null, '', '/p/p1/ideas')
    await mount(store)
    expect(chosen()).toBe('People coming back')
  })

  // Whatever outcome a newer server adds has no words here, and its ideas would stand under a wrong choice.
  it('leaves out an idea about something it has no words for', async () => {
    haveIdeas(idea({ id: 'x', event: { kind: 'walked' }, outcome: {} }))
    await mount()
    expect(choices()).toEqual(['People coming back'])
    expect(screen.queryByText('Walked')).toBeNull()
  })

  // A page translator would make them words that nobody here has seen.
  it("keeps the project's own words as they are", async () => {
    have(CALL)
    haveIdeas(READ, idea({ ...EXPORTED, outcome: reaching({ kind: 'paid' }) }))
    shown('i6')
    await mount()
    for (const words of ['Read the prices', 'Call us', 'Paid']) {
      for (const each of screen.getAllByText(words)) expect(each.closest('[translate="no"]')).toBeTruthy()
    }
  })
})

describe('an address', () => {
  // The rows of an older page could be open side by side.
  it('shows the first idea in it that there still is', async () => {
    haveIdeas(INVITED, EXPORTED, WAITING)
    window.history.replaceState(null, '', '/p/p1/ideas?open=gone,i2,i3')
    await mount()
    expect(large().textContent).toBe('Report exported')
  })

  it('shows what it always does where that idea is gone', async () => {
    haveIdeas(INVITED, EXPORTED)
    shown('gone')
    await mount()
    expect(large().textContent).toBe('Friend invited')
  })
})

describe('before there is a list', () => {
  const ASKS = 'What do you think brings people back?'

  it('never says there are no ideas before the answer', async () => {
    const list = held()
    ideasRPC.list.mockReturnValue(list.call)
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    await list.land(ideasAnswer([]))

    expect(screen.queryByText('Loading')).toBeNull()
    expect(large().textContent).toBe(ASKS)
  })

  // Or a choice would change from the event to the goal's name.
  it('waits for the names of the goals', async () => {
    const goals = held()
    goalsRPC.list.mockReturnValue(goals.call)
    haveIdeas(READ)
    await mount()
    expect(screen.queryByRole('group')).toBeNull()

    await goals.land(answer([CALL]))
    expect(chosen()).toBe('Call us')
  })

  it('goes without the goals when they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    haveIdeas(READ)
    await mount()
    expect(chosen()).toBe('Press “Book a call”')
  })

  it('says that it could not load, and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount()
    expect(screen.getByText("Couldn't load the ideas")).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    haveIdeas(INVITED)
    await press('Retry')
    expect(large().textContent).toBe('Friend invited')
    expect(screen.queryByText("Couldn't load the ideas")).toBeNull()
  })

  // A lost connection keeps the goals away as well, and they name what the ideas are about.
  it('tries the goals again too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = new ConnectError('down', Code.Unavailable)
    ideasRPC.list.mockRejectedValue(down)
    goalsRPC.list.mockRejectedValue(down)
    await mount()

    haveIdeas(READ)
    have(CALL)
    await press('Retry')
    expect(chosen()).toBe('Call us')
  })

  it('says that this server has no ideas', async () => {
    ideasRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    await mount()
    expect(screen.getByText("This Pug server doesn't have ideas yet.")).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Loading')).toBeNull()
  })

  it("starts again in another project, without the last one's ideas", async () => {
    haveIdeas(INVITED)
    const store = await mount()
    const list = held()
    ideasRPC.list.mockReturnValue(list.call)
    await act(async () => store.set(activeProjectAtom, globex))
    expect(screen.queryByText('Friend invited')).toBeNull()

    await list.land(ideasAnswer([EXPORTED]))
    expect(ideasRPC.list).toHaveBeenLastCalledWith({}, { headers: { 'x-project-id': 'p2' } })
    expect(namesIn('Not worth pushing')).toEqual(['Report exported'])
  })

  // What somebody wants more of in one project says nothing about the next.
  it('chooses again in another project', async () => {
    have(PRICING)
    haveIdeas(INVITED)
    const store = await mount()
    await press('Pricing')
    await act(async () => store.set(activeProjectAtom, globex))
    expect(chosen()).toBe('People coming back')
  })
})

describe('who may only look', () => {
  it('is not told to write one', async () => {
    haveIdeas()
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText('No ideas yet.')).toBeTruthy()
    expect(screen.queryByText(/What do you think/)).toBeNull()
  })

  // Somebody else has deleted them meanwhile.
  it('goes on with what there is once the ideas about their choice are gone', async () => {
    have(CALL)
    haveIdeas(INVITED, READ)
    const store = await mount(inAcme(OrgRole.VIEWER))
    expect(chosen()).toBe('People coming back')

    haveIdeas(READ)
    await act(async () => store.set(loadIdeasAtom))
    expect(chosen()).toBe('Call us')
    expect(large().textContent).toBe('Nothing stands out yet')
  })

  it('reads everything, and is offered nothing that is refused', async () => {
    haveIdeas(UNTESTED, INVITED)
    shown('i1', 'open')
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
    await press('Tour finished')
    expect(screen.getByText('Not tested yet')).toBeTruthy()
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'People coming back',
      'Less about this',
      'Friend invited',
      'Tour finished',
    ])
  })
})

it('marks all of its text, and none of the customer', async () => {
  speakTestLanguage()
  have(CALL, PRICING)
  const known = idea({
    ...INVITED,
    test: test(Verdict.HOLDS_UP, {
      comparison: comparison({
        didCount: 30n,
        reachedShare: 0.34,
        othersReachedShare: 0.27,
        restReachedShare: 0.19,
        months: [
          { month: '2026-07', reachedShare: 0.35, othersReachedShare: 0.28 },
          { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 },
        ],
        systems: [
          { system: 'Android', verdict: Verdict.HOLDS_UP },
          { system: 'Windows', verdict: Verdict.NEEDS_MORE_PEOPLE },
        ],
      }),
      laterComparison: { didCount: 64n, neededCount: 400n },
    }),
  })
  haveIdeas(known, READ, WAITING, UNTESTED, EXPORTED)
  for (const { id } of [known, READ, WAITING, UNTESTED]) {
    shown(id, 'open')
    await mount()
    expect(screen.getByText(wide('Rename'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
    cleanup()
  }

  // And where nothing is worth trying.
  for (const ideas of [[WAITING], [EXPORTED], [UNTESTED]]) {
    window.history.replaceState(null, '', '/p/p1/ideas')
    haveIdeas(...ideas)
    await mount()
    expect(unmarkedTexts()).toEqual([])
    cleanup()
  }
})

it('asks for both lists once, in its project', async () => {
  haveIdeas(INVITED)
  await mount()
  expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
  expect(goalsRPC.list).toHaveBeenCalledOnce()
})
