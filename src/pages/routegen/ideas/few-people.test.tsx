import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Journey, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { ideaHref } from '@/lib/goal-link'
import { pageEvent } from '@/test/goal-events'
import { CALL, globex, HEADERS, have, held, inAcme } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import {
  at,
  attempt,
  chosen,
  EXPORTED,
  haveEvents,
  haveIdeas,
  haveJourneys,
  haveVisitors,
  INVITED,
  idea,
  ideasAnswer,
  inList,
  JONAS,
  journey,
  journeysAnswer,
  large,
  MIRA,
  mount,
  person,
  reaching,
  settle,
  shown,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { jwtFor } from '@/test/jwt'
import { translatePage } from '@/test/page-translator'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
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
const CAME_BACK = { kind: { case: 'secondWeekReturn', value: {} } }
const CALLED = { kind: { case: 'sameDayEvent', value: { event: CALL.event } } }

const TOO_EARLY = 'Too early to say what brings people back. Until then:'
const FIRST_VISIT = 'Look at the first visit of people who came back'
const QUESTION = 'What do you think brings people back?'

const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const refuse = (code: Code) => ideasRPC.listJourneys.mockRejectedValue(new ConnectError('no', code))

// What stands large, with the small line above it.
const lines = () => [large().previousElementSibling?.textContent, large().textContent]
const rows = () => [...(document.querySelector(`ul[aria-labelledby="${large().id}"]`)?.children ?? [])]
const names = () => rows().map(row => within(row as HTMLElement).getByRole('link').textContent)
const asked = () => ideasRPC.listJourneys.mock.calls.map(([request]: unknown[]) => request)
const isOfCall = (request: unknown) =>
  (request as { outcome: { kind: { case: string } } }).outcome.kind.case === 'sameDayEvent'

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveEvents()
})
afterEach(() => void vi.useRealTimers())

describe('a few people who got there', () => {
  it('stand large where it is too early to say what brings people back', async () => {
    haveIdeas(WAITING)
    haveJourneys(MIRA, JONAS)
    await mount()

    expect(lines()).toEqual([TOO_EARLY, FIRST_VISIT])
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(rows()[0].textContent).toContain('Look at a product, 6 times')
    expect(ideasRPC.listJourneys).toHaveBeenCalledExactlyOnceWith({ outcome: CAME_BACK, pageToken: '' }, HEADERS)
  })

  it('take no focus by themselves', async () => {
    haveIdeas(WAITING)
    haveJourneys(MIRA)
    await mount()
    expect(names()).toEqual(['Mira Lund'])
    expect(document.activeElement).toBe(document.body)
  })

  it('are those who reached a goal where that is what somebody wants more of', async () => {
    have(CALL)
    haveIdeas(idea({ ...WAITING, outcome: TO_CALL }))
    haveJourneys(MIRA)
    await mount()

    expect(lines()).toEqual([
      'Too early to say what leads to “Call us”. Until then:',
      'Look at how people reached “Call us”',
    ])
    expect(names()).toEqual(['Mira Lund'])
    expect(asked()).toEqual([{ outcome: CALLED, pageToken: '' }])
  })

  it('stand there for who has no idea yet, before anybody is asked for one', async () => {
    haveIdeas()
    haveJourneys(MIRA)
    await mount()

    expect(lines()).toEqual(['No ideas about this yet. To find one:', FIRST_VISIT])
    expect(names()).toEqual(['Mira Lund'])
    expect(screen.getByRole('button', { name: 'Let Pug test it' })).toBeTruthy()
  })

  it('stand there for a new idea where nothing stands out', async () => {
    haveIdeas(EXPORTED, WAITING)
    haveJourneys(MIRA)
    await mount()
    expect(lines()).toEqual(['Nothing stands out yet. For a new idea:', FIRST_VISIT])
  })

  it('stand there for a new idea where nothing stands out but what was tried', async () => {
    const tries = [attempt({ endTime: at('2026-09-10'), result: TryResult.WORKS })]
    haveIdeas(idea({ ...INVITED, tries }))
    haveJourneys(MIRA)
    await mount()
    expect(lines()).toEqual(['Nothing else stands out yet. For a new idea:', FIRST_VISIT])
  })

  it('have the names that the project has for things', async () => {
    have(CALL)
    const exported = idea({ ...WAITING, displayName: 'Took the numbers along', event: { kind: 'report_exported' } })
    haveIdeas(exported)
    const steps = [
      { event: { kind: 'report_exported' }, count: 2 },
      { event: CALL.event, count: 1 },
    ]
    haveJourneys(journey({ profile: MIRA.profile, steps }))
    await mount()
    expect(rows()[0].textContent).toMatch(/Took the numbers along, 2 timesCall us$/)
  })

  it('never take the place of something to try, or of an idea that somebody opens', async () => {
    haveJourneys(MIRA)
    haveIdeas(INVITED, WAITING)
    await mount()
    expect(large().textContent).toBe('Friend invited')
    cleanup()

    shown(WAITING.id)
    haveIdeas(WAITING)
    await mount()
    expect(large().textContent).toBe('Theme changed')
    expect(screen.queryByRole('region', { name: 'When Pug can say more' })).toBeNull()
    expect(ideasRPC.listJourneys).not.toHaveBeenCalled()
  })

  it('go on from what a new test says, on a page that a browser has translated', async () => {
    haveIdeas(WAITING)
    haveJourneys(MIRA)
    const store = await mount()
    translatePage(document.body)
    haveIdeas(idea({ ...WAITING, test: test(Verdict.ONLY_KEEN, { testTime: at('2026-09-21') }) }))
    await act(async () => store.set(loadIdeasAtom))
    expect(lines()[0]).toBe('Nothing stands out yet. For a new idea:')
  })

  it('are there for who may only look', async () => {
    haveIdeas(WAITING)
    haveJourneys(MIRA)
    await mount(inAcme(OrgRole.VIEWER))
    expect(names()).toEqual(['Mira Lund'])
    expect(screen.queryByRole('button', { name: 'Let Pug test it' })).toBeNull()
  })
})

describe('the page without them', () => {
  it.each<[string, () => unknown]>([
    ['nobody got there', () => haveJourneys()],
    ['the server is from before this', () => refuse(Code.Unimplemented)],
    ['somebody may not read profiles', () => refuse(Code.PermissionDenied)],
    ['the event can be no result', () => refuse(Code.InvalidArgument)],
  ])('is what it was where %s', async (_, answers) => {
    answers()
    haveIdeas(WAITING)
    await mount()
    expect(large().textContent).toBe('Too early to say what brings people back')
    expect(screen.queryByRole('region', { name: 'When Pug can say more' })).toBeNull()
    cleanup()

    haveIdeas()
    await mount()
    expect(large().textContent).toBe(QUESTION)
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(screen.queryByText("Couldn't load these people")).toBeNull()
    expect(console.error).not.toHaveBeenCalled()
  })

  // More visitors don't help there, and asking for some would find nobody.
  it('asks for nobody where pug can recognize nobody', async () => {
    const init = { arrivalCount: 0n, reachedCount: 0n, cookielessCount: 900n }
    haveIdeas(idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, init) }))
    haveJourneys(MIRA)
    await mount()
    expect(large().textContent).toBe("Pug can't say what brings people back here")
    expect(ideasRPC.listJourneys).not.toHaveBeenCalled()
  })

  // A few of them accepted cookies, and coming back isn't a choice there.
  it('leaves those out who came back where pug would hardly know anybody again', async () => {
    haveIdeas()
    haveEvents('page_view')
    haveVisitors(20, 900)
    haveJourneys(MIRA)
    await mount()
    expect(screen.queryByText('Mira Lund')).toBeNull()
    expect(screen.queryByText(FIRST_VISIT)).toBeNull()
  })
})

describe('before they are there', () => {
  it('holds their place, and says nothing that could be wrong', async () => {
    const answer = held()
    ideasRPC.listJourneys.mockReturnValue(answer.call)
    haveIdeas(WAITING)
    await mount()
    expect(screen.getByRole('heading', { level: 2, name: 'Loading' })).toBeTruthy()
    expect(screen.queryAllByRole('link')).toEqual([])
    expect(screen.queryByText(QUESTION)).toBeNull()

    await answer.land(journeysAnswer([MIRA]))
    expect(lines()[1]).toBe(FIRST_VISIT)
    expect(names()).toEqual(['Mira Lund'])
    expect(screen.queryByText('Loading')).toBeNull()
  })

  // Often there is nobody to show, and the form would come in the place that is held for them.
  it('is no page yet for who has no idea', async () => {
    const answer = held()
    ideasRPC.listJourneys.mockReturnValue(answer.call)
    have(CALL)
    haveIdeas()
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    await answer.land(journeysAnswer([]))
    expect(large().textContent).toBe('What do you think leads to “Call us”?')
  })

  it('is a page all the same once that takes long', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    const answer = held()
    ideasRPC.listJourneys.mockReturnValue(answer.call)
    haveIdeas()
    await mount()
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByRole('heading', { level: 2, name: 'Loading' })).toBeTruthy()
    expect(chosen()).toBe('People coming back')

    await answer.land(journeysAnswer([MIRA]))
    expect(names()).toEqual(['Mira Lund'])
  })

  it('asks for them while it is counted whether pug can tell who comes back', async () => {
    haveIdeas()
    haveEvents('page_view')
    const count = held()
    haveVisitors(1000, 1000, count.call)
    haveJourneys(MIRA)
    await mount()
    expect(ideasRPC.listJourneys).toHaveBeenCalledExactlyOnceWith({ outcome: CAME_BACK, pageToken: '' }, HEADERS)
    expect(screen.queryByText('Mira Lund')).toBeNull()

    await count.land(undefined)
    await settle()
    expect(names()).toEqual(['Mira Lund'])
    expect(ideasRPC.listJourneys).toHaveBeenCalledOnce()
  })

  it('says that it could not load them, and tries again', async () => {
    refuse(Code.Unavailable)
    haveIdeas(WAITING)
    await mount()
    expect(lines()).toEqual([TOO_EARLY, FIRST_VISIT])
    expect(screen.getByText("Couldn't load these people")).toBeTruthy()

    haveJourneys(MIRA)
    await press('Retry')
    expect(names()).toEqual(['Mira Lund'])
    expect(screen.queryByText("Couldn't load these people")).toBeNull()
    // The button that was pressed is gone.
    expect(document.activeElement?.textContent).toBe('Mira Lund')
  })

  it.each([
    ['the form', [], QUESTION],
    ['what nobody can say yet', [WAITING], 'Too early to say what brings people back'],
  ])('goes on to %s where nobody got there after all', async (_, ideas, line) => {
    refuse(Code.Unavailable)
    haveIdeas(...ideas)
    await mount()
    haveJourneys()
    screen.getByRole('button', { name: 'Retry' }).focus()
    await press('Retry')
    expect(large().textContent).toBe(line)
    expect(document.activeElement).toBe(large())
  })
})

describe('others', () => {
  const OTHERS = 'Show me others'
  const named = (id: string, name: string) => journey({ profile: person(id, { name }), sessionId: id })
  const LUCIA = named('lucia', 'Lucía Marín')
  const pages = (...all: [Journey[], string][]) => {
    for (const [journeys, next] of all) {
      ideasRPC.listJourneys.mockResolvedValueOnce(journeysAnswer(journeys, next))
    }
  }

  it('come below those who are there, until there are no more', async () => {
    haveIdeas(WAITING)
    pages([[MIRA], '1_1'], [[JONAS], '1_2'], [[LUCIA], ''])
    await mount()
    await press(OTHERS)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(document.activeElement?.textContent).toBe('Jonas Beck')

    await press(OTHERS)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck', 'Lucía Marín'])
    expect(document.activeElement?.textContent).toBe('Lucía Marín')
    expect(screen.queryByRole('button', { name: OTHERS })).toBeNull()
    expect(asked()).toEqual(['', '1_1', '1_2'].map(pageToken => ({ outcome: CAME_BACK, pageToken })))
    expect(trackFeature.mock.calls).toEqual(
      Array(2).fill([{ featureId: 'ideas.others', featureName: 'Show other people' }]),
    )
  })

  it('are asked for once by a double click', async () => {
    haveIdeas(WAITING)
    pages([[MIRA], '1_1'])
    await mount()
    const more = held()
    ideasRPC.listJourneys.mockReturnValue(more.call)
    await press(OTHERS)
    await press(OTHERS)
    await more.land(journeysAnswer([JONAS]))
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(ideasRPC.listJourneys).toHaveBeenCalledTimes(2)
  })

  // A list asked for again a day later has moved on.
  it('has nobody twice', async () => {
    haveIdeas(WAITING)
    pages([[MIRA], '1_1'], [[MIRA, JONAS], ''])
    await mount()
    await press(OTHERS)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
  })

  it.each<[string, () => unknown]>([
    ['are there already', () => pages([[MIRA, JONAS], '1_1'], [[MIRA], ''])],
    ['can be asked for no more', () => [pages([[MIRA, JONAS], '1_1']), refuse(Code.Unimplemented)]],
  ])('leave the focus on the last one where they %s, since the button is gone', async (_, answers) => {
    haveIdeas(WAITING)
    answers()
    await mount()
    screen.getByRole('button', { name: OTHERS }).focus()
    await press(OTHERS)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(screen.queryByRole('button', { name: OTHERS })).toBeNull()
    expect(document.activeElement?.textContent).toBe('Jonas Beck')
  })

  it('leave the focus on the button where they are there already and more can come', async () => {
    haveIdeas(WAITING)
    pages([[MIRA, JONAS], '1_1'], [[MIRA], '1_2'], [[LUCIA], ''])
    await mount()
    screen.getByRole('button', { name: OTHERS }).focus()
    await press(OTHERS)
    expect(document.activeElement?.textContent).toBe(OTHERS)
    await press(OTHERS)
    expect(document.activeElement?.textContent).toBe('Lucía Marín')
  })

  describe('asked for by somebody who may not read profiles any more', () => {
    beforeEach(async () => {
      have(CALL)
      haveIdeas(WAITING)
      ideasRPC.listJourneys.mockImplementation(async (...[request]: unknown[]) =>
        isOfCall(request) ? journeysAnswer([JONAS]) : journeysAnswer([MIRA], '1_1'),
      )
      await mount()
      await press('Call us')
      expect(names()).toEqual(['Jonas Beck'])
      await press('People coming back')
      expect(names()).toEqual(['Mira Lund'])

      refuse(Code.PermissionDenied)
      screen.getByRole('button', { name: OTHERS }).focus()
      await press(OTHERS)
    })

    it('take those who are there away', async () => {
      expect(screen.queryByText('Mira Lund')).toBeNull()
      expect(large().textContent).toBe('Too early to say what brings people back')
      expect(document.activeElement).toBe(large())
      expect(screen.queryByRole('button', { name: OTHERS })).toBeNull()
    })

    // They were asked for before, and the page keeps them for a while.
    it('take those away who reached something else', async () => {
      await press('Call us')
      expect(screen.queryByText('Jonas Beck')).toBeNull()
      expect(large().textContent).toBe('What do you think leads to “Call us”?')
    })
  })

  it('leaves those who are there when it fails, and the focus on the button', async () => {
    haveIdeas(WAITING)
    pages([[MIRA], '1_1'])
    await mount()
    refuse(Code.DeadlineExceeded)
    screen.getByRole('button', { name: OTHERS }).focus()
    await press(OTHERS)
    expect(names()).toEqual(['Mira Lund'])
    expect(screen.getByRole('status').textContent).toBe("Couldn't load more people.")
    expect(document.activeElement?.textContent).toBe('Try again')

    const more = held()
    ideasRPC.listJourneys.mockReturnValue(more.call)
    await press('Try again')
    expect(screen.getByRole('status').textContent).toBe('')
    await more.land(journeysAnswer([JONAS]))
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(document.activeElement?.textContent).toBe('Jonas Beck')
    expect(asked().slice(1)).toEqual(Array(2).fill({ outcome: CAME_BACK, pageToken: '1_1' }))
  })
})

describe('the way back from a visit', () => {
  it('finds them as they were, and asks again only after a while', async () => {
    haveIdeas(WAITING)
    ideasRPC.listJourneys.mockResolvedValueOnce(journeysAnswer([MIRA], '1_1'))
    ideasRPC.listJourneys.mockResolvedValueOnce(journeysAnswer([JONAS]))
    const store = await mount()
    await press('Show me others')
    cleanup()

    vi.setSystemTime(new Date('2026-09-21T12:09:00Z'))
    await mount(store)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(ideasRPC.listJourneys).toHaveBeenCalledTimes(2)
    cleanup()

    vi.setSystemTime(new Date('2026-09-21T12:11:00Z'))
    haveJourneys(JONAS)
    await mount(store)
    expect(names()).toEqual(['Jonas Beck'])
    expect(ideasRPC.listJourneys).toHaveBeenCalledTimes(3)
  })

  // Nobody has to count again whether pug can tell who comes back, where somebody is there who did.
  it('needs no count before they are there again, for who has no idea yet', async () => {
    haveIdeas()
    haveEvents('page_view')
    haveVisitors(1000)
    haveJourneys(MIRA)
    const store = await mount()
    expect(names()).toEqual(['Mira Lund'])
    cleanup()

    haveVisitors(1000, 1000, new Promise(() => {}))
    await mount(store)
    expect(names()).toEqual(['Mira Lund'])
  })

  it('asks again at once where it could not load them before', async () => {
    haveIdeas(WAITING)
    refuse(Code.Unavailable)
    const store = await mount()
    expect(screen.getByText("Couldn't load these people")).toBeTruthy()
    cleanup()

    vi.setSystemTime(new Date('2026-09-21T12:01:00Z'))
    haveJourneys(MIRA)
    await mount(store)
    expect(names()).toEqual(['Mira Lund'])
  })

  // One that hangs fails a minute later, which can be long after the next one has answered.
  it.each<[string, (first: ReturnType<typeof held>) => unknown]>([
    ['answers', first => first.land(journeysAnswer([MIRA], '1_1'))],
    ['fails', first => first.fail(new ConnectError('no', Code.DeadlineExceeded))],
    ['is refused', first => first.fail(new ConnectError('no', Code.PermissionDenied))],
  ])('keeps those asked for since where the request from before %s only then', async (_, end) => {
    haveIdeas(WAITING)
    const first = held()
    ideasRPC.listJourneys.mockReturnValueOnce(first.call)
    const store = await mount()
    cleanup()

    vi.setSystemTime(new Date('2026-09-21T12:00:30Z'))
    ideasRPC.listJourneys.mockResolvedValueOnce(journeysAnswer([MIRA], '1_1'))
    ideasRPC.listJourneys.mockResolvedValueOnce(journeysAnswer([JONAS]))
    await mount(store)
    await press('Show me others')
    await end(first)
    expect(names()).toEqual(['Mira Lund', 'Jonas Beck'])
    expect(screen.queryByText("Couldn't load these people")).toBeNull()
  })

  // Who may not read profiles, for one.
  it('never shows them to another account', async () => {
    haveIdeas(WAITING)
    haveJourneys(MIRA)
    const store = inAcme()
    store.set(jwtAtom, jwtFor('cust-1'))
    await mount(store)
    expect(names()).toEqual(['Mira Lund'])
    cleanup()

    store.set(jwtAtom, jwtFor('cust-2'))
    refuse(Code.PermissionDenied)
    await mount(store)
    expect(screen.queryByText('Mira Lund')).toBeNull()
  })

  it('never shows them in another project', async () => {
    haveIdeas(WAITING)
    const late = held()
    ideasRPC.listJourneys.mockReturnValueOnce(late.call)
    const store = await mount()
    haveJourneys(JONAS)
    await act(async () => store.set(activeProjectAtom, globex))
    await late.land(journeysAnswer([MIRA]))
    expect(names()).toEqual(['Jonas Beck'])
  })
})

describe('what else somebody can want more of', () => {
  it('has people of its own, each asked for once', async () => {
    have(CALL)
    haveIdeas()
    ideasRPC.listJourneys.mockImplementation(async (...[request]: unknown[]) =>
      journeysAnswer([isOfCall(request) ? JONAS : MIRA]),
    )
    await mount()
    expect(names()).toEqual(['Jonas Beck'])
    await press('People coming back')
    expect(names()).toEqual(['Mira Lund'])
    await press('Call us')
    expect(names()).toEqual(['Jonas Beck'])
    expect(ideasRPC.listJourneys).toHaveBeenCalledTimes(2)
  })

  it('leaves the focus on what was pressed, whatever stands large then', async () => {
    have(CALL)
    haveIdeas(WAITING)
    haveJourneys(MIRA)
    await mount()
    const choice = screen.getByRole('button', { name: 'Call us' })
    choice.focus()
    await press('Call us')
    expect(large().textContent).toBe('Look at how people reached “Call us”')
    expect(document.activeElement).toBe(choice)
  })

  // That is mostly nobody where nobody got to the first one either, and the page would jump there and back.
  it('leaves the form there until somebody is known', async () => {
    have(CALL)
    haveIdeas()
    const answer = held()
    ideasRPC.listJourneys.mockImplementation((...[request]: unknown[]) =>
      isOfCall(request) ? Promise.resolve(journeysAnswer([])) : answer.call,
    )
    await mount()
    await press('People coming back')
    expect(large().textContent).toBe(QUESTION)

    await answer.land(journeysAnswer([MIRA]))
    expect(names()).toEqual(['Mira Lund'])
  })
})

describe('an idea of your own', () => {
  it('is behind a press, and Cancel leads back to the people', async () => {
    haveIdeas()
    haveJourneys(MIRA)
    await mount()
    await press('Let Pug test it')
    expect(large().textContent).toBe(QUESTION)

    await press('Cancel')
    expect(names()).toEqual(['Mira Lund'])
    expect(document.activeElement?.textContent).toBe('Let Pug test it')
    expect(ideasRPC.listJourneys).toHaveBeenCalledOnce()
  })

  it('asks for nobody where a link has filled it in', async () => {
    window.history.replaceState(null, '', `/p/p1${ideaHref(pageEvent('/pricing', '/pricing/'))}`)
    haveIdeas(WAITING)
    await mount()
    expect(large().textContent).toBe(QUESTION)
    expect(ideasRPC.listJourneys).not.toHaveBeenCalled()
  })
})

describe('when Pug can say more', () => {
  const MORE = 'When Pug can say more'
  const EVERY_NIGHT = 'Pug tests your ideas again every night, and answers once there are enough.'
  const SO_FAR = 'Of the 84 new people since Jun 22, 6 came back in their second week.'
  const few = (init: Parameters<typeof test>[1] = {}) =>
    idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 84n, reachedCount: 6n, ...init }) })

  // What it says below its title, line by line.
  const said = () =>
    inList(MORE)
      .getAllByText(/./, { selector: 'p' })
      .map(({ textContent }) => textContent?.replace(/\s+/g, ' ').trim())
  const read = async (ideas: Parameters<typeof haveIdeas>, nightly = true) => {
    cleanup()
    const nightlyTestTime = nightly ? at('2026-09-20') : undefined
    ideasRPC.list.mockImplementation(async () => ideasAnswer(ideas, { nightlyTestTime }))
    haveJourneys(MIRA)
    await mount()
    return screen.queryByRole('region', { name: MORE }) ? said() : undefined
  }

  it('stands beside them, with the day where somebody knows it', async () => {
    const comparison = { didCount: 12n, neededCount: 90n, expectedTime: at('2026-11-03') }
    expect(await read([few({ comparison })])).toEqual(['Around Nov 3', SO_FAR])
    expect(await read([few()])).toEqual([`${SO_FAR} ${EVERY_NIGHT}`])
    expect(await read([UNTESTED])).toEqual(['Tonight', "Pug hasn't tested your ideas yet."])
  })

  it('says why nobody counts yet where pug is new', async () => {
    const init = { arrivalCount: 0n, reachedCount: 0n, countingStartTime: at('2026-09-12') }
    expect((await read([few(init)]))?.[0]).toMatch(/^Pug is new here.* can be tested from Sep 27 on/)
  })

  it('says whom it leaves out where many come without cookies', async () => {
    const init = { cookielessCount: 900n, countingStartTime: at('2025-02-01') }
    expect(await read([few(init)])).toEqual([
      `${SO_FAR} ${EVERY_NIGHT}`,
      "Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here. How consent works",
    ])
  })

  // Nobody would test them by that day.
  it('names no day where pug tests nothing at night', async () => {
    const comparison = { didCount: 12n, neededCount: 90n, expectedTime: at('2026-11-03') }
    expect(await read([few({ comparison })], false)).toEqual([
      SO_FAR,
      expect.stringContaining("Pug hasn't tested ideas at night lately"),
    ])
    expect(await read([UNTESTED], false)).toEqual(["Pug hasn't tested your ideas yet."])
  })

  it('goes by a new test on a page that a browser has translated', async () => {
    haveIdeas(few())
    haveJourneys(MIRA)
    const store = await mount()
    translatePage(document.body)
    haveIdeas(few({ reachedCount: 7n, testTime: at('2026-09-21') }))
    await act(async () => store.set(loadIdeasAtom))
    expect(said()).toEqual([`${SO_FAR.replace('6 came', '7 came')} ${EVERY_NIGHT}`])
  })

  it('is not there where pug has said what it can, or has nothing to test', async () => {
    expect(await read([EXPORTED])).toBeUndefined()
    expect(await read([])).toBeUndefined()
  })
})

it('marks all of its text, and none of the customer', async () => {
  speakTestLanguage()
  have(CALL)
  const steps = [
    { event: { kind: 'product_viewed' }, count: 6 },
    { event: { kind: 'theme_changed' }, count: 1 },
  ]
  const nameless = (arrival: Journey['arrival']) =>
    journey({ profile: person(`${arrival?.channel}`, {}, { city: 'Pune' }), returnDayCount: 1, arrival, steps })
  haveJourneys(
    MIRA,
    ...[{ utmCampaign: 'spring' }, { channel: 'Email' }].map(each => nameless(journey({ arrival: each }).arrival)),
    journey({ profile: person('p8'), startTime: at('2026-09-10'), outcomeTime: at('2026-09-10') }),
  )
  for (const ideas of [[WAITING], [EXPORTED], [], [idea({ ...WAITING, outcome: TO_CALL })]]) {
    haveIdeas(...ideas)
    await mount()
    expect(rows()).toHaveLength(4)
    expect(unmarkedTexts()).toEqual([])
    cleanup()
  }
  refuse(Code.Unavailable)
  haveIdeas(WAITING)
  await mount()
  expect(unmarkedTexts()).toEqual([])
})
