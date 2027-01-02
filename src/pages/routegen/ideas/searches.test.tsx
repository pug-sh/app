import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Idea, type Search, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ideaHref } from '@/lib/goal-link'
import { CALL, have, held, inAcme } from '@/test/goals'
import { insightsRPC } from '@/test/goals-rpc'
import {
  at,
  attempt,
  choices,
  chosen,
  EXPORTED,
  eventsAnswer,
  haveEvents,
  haveIdeas,
  haveJourneys,
  haveSearches,
  haveVisitors,
  INVITED,
  idea,
  ideasAnswer,
  large,
  MIRA,
  mount,
  namesIn,
  reaching,
  SHARES,
  search,
  searchesAnswer,
  settle,
  shown,
  test,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { loadSearchesAtom } from './searches.atoms'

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
const found = (kind: string, verdict: Verdict, more: Partial<Idea> = {}) =>
  idea({ id: kind, event: { kind }, test: test(verdict, { testTime: at('2026-09-18'), comparison: SHARES }), ...more })
const few = (kind: string, more: Partial<Idea> = {}) =>
  found(kind, Verdict.NEEDS_MORE_PEOPLE, {
    test: test(Verdict.NEEDS_MORE_PEOPLE, {
      testTime: at('2026-09-18'),
      comparison: { didCount: 120n, neededCount: 900n },
    }),
    ...more,
  })
const PLAYED = found('video_played', Verdict.HOLDS_UP)
const READ = found('help_read', Verdict.NO_DIFFERENCE)
const TAKEN = few('tour_taken')

// A quarter of the way, with two months to go.
const ON_ITS_WAY = {
  arrivalCount: 300n,
  neededArrivalCount: 1200n,
  expectedTime: at('2026-11-03'),
  finds: [TAKEN],
  triedCount: 1n,
}

// Pug came to the project a few weeks ago, and somebody has an idea already.
const NOBODY_YET = { arrivalCount: 0n, countingStartTime: at('2026-09-12') }
const TOO_NEW = idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, NOBODY_YET) })

const QUESTION = 'What do you think brings people back?'
const WHEN = 'When Pug can say more'
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const textOf = ({ textContent }: Element) => textContent?.replace(/\s+/g, ' ').trim()
const when = () => screen.queryByRole('region', { name: WHEN })
const told = () => [...(when()?.querySelectorAll('p') ?? [])].map(textOf)
const bar = () => when()?.querySelector<HTMLElement>('[aria-hidden] > *')?.style.width
// What stands large, with the lines around it.
const lines = () => [...(large().parentElement?.children ?? [])].filter(each => each.tagName !== 'UL').map(textOf)
const see = async (...searches: Search[]) => {
  cleanup()
  haveSearches(...searches)
  return mount()
}
const asViewer = () => inAcme(OrgRole.VIEWER)

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveEvents()
  haveIdeas()
  haveJourneys(MIRA)
})
afterEach(() => void vi.useRealTimers())

describe('when pug can say more', () => {
  it('is by a day, with how far that is', async () => {
    await see(search(ON_ITS_WAY))
    expect(told()).toEqual(['By Nov 3', '300 new visitors so far. Pug needs at most 1,200 for its first answer.'])
    expect(bar()).toBe('25%')
    expect(large().previousElementSibling?.textContent).toBe('Too early to say what brings people back. Until then:')
  })

  it('goes by visits for a goal', async () => {
    have(CALL)
    await see(search({ ...ON_ITS_WAY, outcome: TO_CALL, arrivalCount: 1n }))
    await press('Call us')
    expect(told()).toEqual(['By Nov 3', '1 visit so far. Pug needs at most 1,200 for its first answer.'])
  })

  // The next search says a new one.
  it('names no day that is over, nor one on which nobody will look', async () => {
    const soFar = '300 new visitors so far. Pug needs at most 1,200 for its first answer.'
    await see(search({ ...ON_ITS_WAY, expectedTime: at('2026-09-20') }))
    expect(told()).toEqual([soFar])
    expect(bar()).toBe('25%')
    // That was at noon, and the day isn't over.
    vi.setSystemTime(new Date('2026-09-21T18:00:00Z'))
    await see(search({ ...ON_ITS_WAY, expectedTime: at('2026-09-21') }))
    expect(told()[0]).toBe('By Sep 21')

    // The job that looks and tests has stopped. Nobody can test again what it found.
    cleanup()
    ideasRPC.list.mockImplementation(async () => ideasAnswer([], { nightlyTestTime: undefined }))
    ideasRPC.listSearches.mockImplementation(async () => searchesAnswer([search(ON_ITS_WAY)], false))
    await mount()
    expect(told()).toEqual([soFar])
  })

  it('is unknown where pug can not say how many it takes', async () => {
    await see(search({ arrivalCount: 300n, finds: [TAKEN] }))
    expect(told()).toEqual(["300 new visitors so far. Pug can't say yet how many it takes."])
    expect(bar()).toBeUndefined()
  })

  it('waits for something that enough people do', async () => {
    await see(search({ arrivalCount: 300n }))
    expect(told()).toEqual([
      'Pug tries what 100 visitors or more have done, unless nearly everybody does it. There is nothing like that yet.',
    ])
    expect(large().previousElementSibling?.textContent).toBe('Too early to say what brings people back. Until then:')
  })

  // A goal that somebody set a minute ago, or a project of today.
  it('is tomorrow where pug has not looked yet', async () => {
    have(CALL)
    await see(search(ON_ITS_WAY))
    await press('Call us')
    expect(told()).toEqual(['By tomorrow', "Pug hasn't looked at this yet."])
    expect(large().previousElementSibling?.textContent).toBe('No ideas about this yet. To find one:')
  })

  // Pug looks into coming back and into goals, and into nothing else.
  it('promises nothing for what is no goal', async () => {
    haveIdeas(idea({ ...WAITING, outcome: reaching({ kind: 'paid' }) }))
    await see(search(ON_ITS_WAY))
    await press('Paid')
    expect(told()).toEqual([expect.stringMatching(/^Too few visitors have done any of these so far\./)])
  })

  it('says why nobody counts in a new project', async () => {
    haveEvents('screen_view')
    await see(search({ arrivalCount: 0n, countingStartTime: at('2026-09-12') }))
    expect(told()).toEqual([expect.stringMatching(/^Pug is new here, .* can be tested from Sep 27 on/)])
  })

  it('says whom it leaves out where many come without cookies', async () => {
    const mixed = { cookielessCount: 900n, countingStartTime: at('2025-02-01') }
    await see(search({ ...ON_ITS_WAY, ...mixed }))
    expect(told().slice(1)).toEqual([
      '300 new visitors so far. Pug needs at most 1,200 for its first answer.',
      "Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here. How consent works",
    ])

    // A goal counts them too, and here there is nobody else.
    have(CALL)
    await see(search({ ...ON_ITS_WAY, ...mixed, outcome: TO_CALL, arrivalCount: 900n }))
    await press('Call us')
    expect(told().slice(1)).toEqual(['900 visits so far. Pug needs at most 1,200 for its first answer.'])
  })

  it('is not said where there is something to try, or an answer', async () => {
    await see(search({ finds: [PLAYED, TAKEN] }))
    expect(large().textContent).toBe('Video played')
    expect(when()).toBeNull()
    await see(search({ finds: [READ, TAKEN] }))
    expect(when()).toBeNull()

    haveIdeas(INVITED)
    await see()
    expect(large().textContent).toBe('Friend invited')
    expect(when()).toBeNull()
  })

  // The lists would move up under somebody's hands.
  it('stays where it is beside a name that somebody opens, and beside the form', async () => {
    await see(search(ON_ITS_WAY))
    await press('Tour taken')
    expect(large().textContent).toBe('Tour taken')
    expect(told()[0]).toBe('By Nov 3')
    await press('Test your own idea')
    expect(large().textContent).toBe(QUESTION)
    expect(told()[0]).toBe('By Nov 3')
  })

  // Only until the next search, which counts that idea.
  it('goes by what somebody has just written down where pug had nothing to try', async () => {
    haveIdeas(WAITING)
    await see(search({ arrivalCount: 300n }))
    expect(told()).toEqual([expect.stringMatching(/^Too few people have done any of these so far\./)])
  })

  // An idea that somebody wrote down is tested every night, and pug's own search isn't.
  it('goes by the search also where somebody has an idea', async () => {
    haveIdeas(WAITING)
    await see(search(ON_ITS_WAY))
    expect(told()[0]).toBe('By Nov 3')
    expect(namesIn("Can't say yet")).toEqual(['Theme changed', 'Tour taken'])
  })
})

describe('without anything to try', () => {
  it('says how many things pug tried, above those who got there', async () => {
    await see(search({ finds: [READ], triedCount: 48n }))
    expect(large().previousElementSibling?.textContent).toBe(
      'Nothing stands out yet. Pug tried 48 things and keeps looking. For a new idea:',
    )
    await see(search({ finds: [READ], triedCount: 1n }))
    expect(large().previousElementSibling?.textContent).toMatch(/Pug tried 1 thing and keeps looking\./)
  })

  // Pug tries no screens of an app, so it can have had nothing to try.
  it('counts what somebody has written down since', async () => {
    haveIdeas(EXPORTED)
    await see(search({ arrivalCount: 300n }))
    expect(large().previousElementSibling?.textContent).toBe(
      'Nothing stands out yet. Pug tried 1 thing and keeps looking. For a new idea:',
    )
    haveJourneys()
    await see(search({ arrivalCount: 300n }))
    expect(lines()).toEqual(['Nothing stands out yet', 'Pug tried 1 thing and keeps looking.'])
  })

  it('says it of everything else where something was tried', async () => {
    const tries = [attempt({ endTime: at('2026-09-10'), result: TryResult.DID_NOT_HELP })]
    haveIdeas(idea({ ...EXPORTED, tries }))
    await see(search({ triedCount: 48n }))
    expect(large().previousElementSibling?.textContent).toBe(
      'Nothing else stands out yet. Pug tried 48 things and keeps looking. For a new idea:',
    )
    haveJourneys()
    await see(search({ triedCount: 48n }))
    expect(lines()).toEqual(['Nothing else stands out yet', 'Pug tried 48 things and keeps looking.'])
  })

  it('does not say that it keeps looking where nobody does', async () => {
    ideasRPC.listSearches.mockImplementation(async () => searchesAnswer([search({ finds: [READ] })], false))
    await mount()
    expect(large().previousElementSibling?.textContent).toBe('Nothing stands out yet. For a new idea:')

    cleanup()
    haveJourneys()
    await mount()
    expect(lines()).toEqual([
      'Nothing stands out yet',
      "Pug tested 1 thing that people do here. It isn't worth trying so far.",
    ])
  })

  it('says it large where there is nobody to show', async () => {
    haveJourneys()
    await see(search({ finds: [READ], triedCount: 48n }))
    expect(lines()).toEqual(['Nothing stands out yet', 'Pug tried 48 things and keeps looking.'])
    expect(namesIn('Not worth pushing')).toEqual(['Help read'])
  })

  // That stands at the right.
  it('says only once why it is too early', async () => {
    haveJourneys()
    await see(search(ON_ITS_WAY))
    expect(lines()).toEqual(['Too early to say what brings people back'])
    expect(told()).toHaveLength(2)

    // Nor that pug has stopped testing the project's ideas, which it says before its own first look too.
    ideasRPC.list.mockImplementation(async () => ideasAnswer([WAITING], { nightlyTestTime: undefined }))
    for (const searches of [[search(ON_ITS_WAY)], []]) {
      await see(...searches)
      expect(lines()).toEqual(['Too early to say what brings people back'])
      expect(told().at(-1)).toMatch(/^Pug hasn't tested ideas at night lately/)
    }

    // Nor why nobody counts yet.
    haveIdeas(TOO_NEW)
    await see(search(NOBODY_YET))
    expect(lines()).toEqual(['Too early to say what brings people back'])
    expect(told()).toEqual([expect.stringMatching(/^Pug is new here/)])
  })

  // Somebody writes down an idea in a project's first weeks.
  it('says in what is open only from when on that can be tested, where the reason stands beside it', async () => {
    haveIdeas(TOO_NEW)
    shown('i3')
    for (const searches of [[search(NOBODY_YET)], []]) {
      await see(...searches)
      expect(lines()).toEqual([
        "Can't say yet",
        'Theme changed',
        'Pug can test this from Sep 27 on.',
        'More about this',
      ])
      expect(told()).toEqual([expect.stringMatching(/^Pug is new here/)])
    }

    // Nothing stands beside it where pug doesn't look by itself.
    ideasRPC.listSearches.mockImplementation(async () => searchesAnswer([], false))
    cleanup()
    await mount()
    expect(lines()[2]).toMatch(/^Pug is new here, .* can be tested from Sep 27 on/)
    expect(when()).toBeNull()
  })

  it('has the form large where there is neither somebody to show nor anything that it tried', async () => {
    haveJourneys()
    await see(search({ arrivalCount: 300n }))
    expect(large().textContent).toBe(QUESTION)
    expect(told()).toHaveLength(1)
  })

  // Somebody has an idea about it, or coming back would be no choice here.
  it('says that pug can recognize nobody, and no day', async () => {
    const nobody = { arrivalCount: 0n, reachedCount: 0n, cookielessCount: 900n }
    haveIdeas(idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, nobody) }))
    await see(search({ arrivalCount: 0n, cookielessCount: 900n, triedCount: 1n }))
    expect(large().textContent).toBe("Pug can't say what brings people back here")
    expect(when()).toBeNull()
    expect(ideasRPC.listJourneys).not.toHaveBeenCalled()
  })
})

describe('what somebody can want more of', () => {
  const LONG_AGO = { countingStartTime: at('2025-02-01') }
  beforeEach(() => {
    have(CALL)
    haveEvents('page_view')
    haveVisitors(12, 4000)
  })

  it('is coming back where a search knows enough of them again, and nobody counts that anew', async () => {
    await see(search({ ...LONG_AGO, arrivalCount: 40n, cookielessCount: 9000n, finds: [TAKEN] }))
    expect(choices()).toEqual(['Call us'])
    await see(search({ ...LONG_AGO, arrivalCount: 400n, cookielessCount: 9000n, finds: [TAKEN] }))
    expect(choices()).toEqual(['People coming back', 'Call us'])
    expect(insightsRPC.query).not.toHaveBeenCalled()
  })

  // An app knows its people by their device, and a search counts them along with the visitors of its website.
  describe('in an app where a search knows hardly anybody again', () => {
    const FEW = { ...LONG_AGO, arrivalCount: 40n, cookielessCount: 9000n, finds: [TAKEN] }
    const OPENED = found('form_opened', Verdict.HOLDS_UP, { outcome: TO_CALL })
    const forCall = () => search({ ...LONG_AGO, outcome: TO_CALL, finds: [OPENED] })
    const roles = [
      ['who may write', OrgRole.MEMBER],
      ['who may only look', OrgRole.VIEWER],
    ] as const
    const holdEvents = () => {
      const sends = held()
      insightsRPC.getFilterSchema.mockReturnValue(sends.call)
      return async (...names: string[]) => {
        await sends.land(eventsAnswer(...names))
        await settle()
      }
    }

    it.each(roles)('is coming back as well, for %s', async (_, role) => {
      haveEvents('page_view', 'screen_view')
      haveSearches(search(FEW), forCall())
      await mount(inAcme(role))
      expect(choices()).toEqual(['People coming back', 'Call us'])
      expect(insightsRPC.query).not.toHaveBeenCalled()
    })

    it.each(roles)('holds its place until that is known to be one, for %s', async (_, role) => {
      const land = holdEvents()
      haveSearches(search(FEW), forCall())
      await mount(inAcme(role))
      expect(large().textContent).toBe('Form opened')
      expect(choices()).toEqual(['Call us'])
      const room = screen.getByRole('group', { name: 'What do you want more of?' }).firstElementChild
      expect(room?.getAttribute('data-slot')).toBe('skeleton')

      await land('screen_view')
      expect(choices()).toEqual(['People coming back', 'Call us'])
      expect(chosen()).toBe('Call us')
    })

    it.each(roles)('waits for that where the page would open with it, for %s', async (_, role) => {
      have()
      const land = holdEvents()
      haveSearches(search(FEW))
      await mount(inAcme(role))
      expect(screen.getByText('Loading')).toBeTruthy()
      await land('screen_view')
      expect(chosen()).toBe('People coming back')
    })

    // Nobody has to know then whether it is an app.
    it('is one at once where somebody has an idea about it', async () => {
      holdEvents()
      haveIdeas(WAITING)
      haveSearches(search(FEW), forCall())
      await mount()
      expect(choices()).toEqual(['People coming back', 'Call us'])
    })
  })

  // A search counts nobody in a project's first weeks.
  it('goes by the visitors of the last days where pug is new', async () => {
    await see(search({ arrivalCount: 0n, countingStartTime: at('2026-09-12') }))
    expect(choices()).toEqual(['Call us'])
    haveVisitors(500)
    await see(search({ arrivalCount: 0n, countingStartTime: at('2026-09-12') }))
    expect(choices()).toEqual(['People coming back', 'Call us'])
  })

  // An idea needs two different things, whatever pug tried for the one.
  it('asks for a goal where a new idea is about the only one', async () => {
    haveIdeas()
    window.history.replaceState(null, '', ideaHref(CALL.event as NonNullable<typeof CALL.event>))
    const forCall = search({ outcome: TO_CALL, finds: [few('tour_taken', { outcome: TO_CALL })] })
    await see(search({ ...LONG_AGO, arrivalCount: 40n, cookielessCount: 9000n }), forCall)
    expect(large().textContent).toBe('What do you want more of?')
  })
})

describe('what the page opens with', () => {
  // An app lives by who comes back, and a website by its goals.
  it('waits for what the project sends where that decides it', async () => {
    have(CALL)
    const sends = held()
    insightsRPC.getFilterSchema.mockReturnValue(sends.call)
    await see(search(ON_ITS_WAY), search({ ...ON_ITS_WAY, outcome: TO_CALL }))
    expect(screen.getByText('Loading')).toBeTruthy()
    await sends.land(eventsAnswer('screen_view'))
    await settle()
    expect(chosen()).toBe('People coming back')

    haveEvents('page_view')
    haveVisitors(500)
    await see(search(ON_ITS_WAY), search({ ...ON_ITS_WAY, outcome: TO_CALL }))
    expect(chosen()).toBe('Call us')
  })

  it('is what has something to try, at once', async () => {
    have(CALL)
    insightsRPC.getFilterSchema.mockReturnValue(held().call)
    await see(search(ON_ITS_WAY), search({ outcome: TO_CALL, finds: [found('form_opened', Verdict.HOLDS_UP)] }))
    expect(chosen()).toBe('Call us')
    expect(large().textContent).toBe('Form opened')
  })

  it('is what a link leads to, also where pug found it', async () => {
    shown('tour_taken')
    await see(search({ finds: [PLAYED, TAKEN] }))
    expect(large().textContent).toBe('Tour taken')
  })
})

describe('who may only look', () => {
  it('sees what pug found where nobody has written an idea down', async () => {
    haveSearches(search({ finds: [PLAYED, READ] }))
    await mount(asViewer())
    expect(large().textContent).toBe('Video played')
    expect(screen.queryByText('No ideas yet.')).toBeNull()
    expect(screen.getAllByRole('button').map(textOf)).toEqual(['People coming back', 'How does Pug know?', 'Help read'])
  })

  it('sees when it can say more, with somebody to show or without', async () => {
    haveSearches(search(ON_ITS_WAY))
    await mount(asViewer())
    expect(screen.getByText('Mira Lund')).toBeTruthy()
    expect(told()[0]).toBe('By Nov 3')
    cleanup()

    haveJourneys()
    for (const finds of [[TAKEN], []]) {
      haveSearches(search({ ...ON_ITS_WAY, finds, triedCount: BigInt(finds.length) }))
      await mount(asViewer())
      expect(lines()).toEqual(['Too early to say what brings people back'])
      expect(told()[0]).toBe('By Nov 3')
      cleanup()
    }
  })

  it('opens an app with coming back too', async () => {
    have(CALL)
    haveEvents('screen_view')
    haveSearches(search(ON_ITS_WAY), search({ ...ON_ITS_WAY, outcome: TO_CALL }))
    await mount(asViewer())
    expect(chosen()).toBe('People coming back')
  })

  it('is not told that there are no ideas when they could not be loaded', async () => {
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount(asViewer())
    expect(screen.getByText("Couldn't load what Pug found")).toBeTruthy()
    expect(screen.queryByText('No ideas yet.')).toBeNull()
  })
})

describe('the request', () => {
  const TOO_EARLY = 'Too early to say what brings people back. Until then:'
  const FAILED = "Couldn't load what Pug found"
  const BOTH = ['Video played', 'Theme changed']

  it('goes out with the others, and the page comes once it is answered', async () => {
    haveIdeas(WAITING)
    const asked = held()
    ideasRPC.listSearches.mockReturnValue(asked.call)
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    await asked.land(searchesAnswer([search({ finds: [PLAYED] })]))
    expect(large().textContent).toBe('Video played')
    expect(ideasRPC.listSearches).toHaveBeenCalledOnce()
  })

  it('leaves the page as it was on a server from before this', async () => {
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('unknown', Code.Unimplemented))
    haveIdeas(WAITING)
    await mount()
    expect(large().previousElementSibling?.textContent).toBe(TOO_EARLY)
    expect(told()[0]).toBe(
      'Too few people have done any of these so far. Pug tests your ideas again every night, and answers once there are enough.',
    )
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('can fail, which leaves the ideas where they are, and is asked again', async () => {
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    haveIdeas(WAITING)
    await mount()
    expect(large().previousElementSibling?.textContent).toBe(TOO_EARLY)
    expect(screen.getByText(FAILED)).toBeTruthy()

    haveSearches(search({ finds: [PLAYED] }))
    await press('Retry')
    expect(large().textContent).toBe('Video played')
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(ideasRPC.list).toHaveBeenCalledOnce()
  })

  // The page opens with what it knew, and the answer comes after that.
  it.each([
    ['can fail on the way back to the page, which leaves everything there', Code.Unavailable, [BOTH, BOTH]],
    ['takes away what whoever looks may not see any more', Code.PermissionDenied, [['Theme changed'], []]],
  ])('%s', async (_, code, [withoutFinds, withoutIdeas]) => {
    const left = () => BOTH.filter(name => screen.queryAllByText(name).length > 0)
    haveIdeas(WAITING)
    haveSearches(search({ finds: [PLAYED] }))
    const store = await mount()
    expect(left()).toEqual(BOTH)
    cleanup()

    ideasRPC.listSearches.mockRejectedValue(new ConnectError('no', code))
    await mount(store)
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(left()).toEqual(withoutFinds)
    cleanup()

    ideasRPC.list.mockRejectedValue(new ConnectError('no', code))
    await mount(store)
    expect(screen.getByText("Couldn't load the ideas")).toBeTruthy()
    expect(left()).toEqual(withoutIdeas)
  })

  it('is asked again with the ideas where both failed, which the page says once', async () => {
    for (const each of [ideasRPC.list, ideasRPC.listSearches]) {
      each.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    }
    await mount()
    expect(screen.getByText("Couldn't load the ideas")).toBeTruthy()
    expect(screen.queryByText(FAILED)).toBeNull()

    haveIdeas()
    haveSearches(search({ finds: [PLAYED] }))
    await press('Retry')
    expect(large().textContent).toBe('Video played')
  })
})

describe('on a page that a browser has translated', () => {
  it('says of another choice what holds for that', async () => {
    have(CALL)
    await see(search(ON_ITS_WAY))
    translatePage(document.body)
    await press('Call us')
    expect(told()).toEqual(['By tomorrow', "Pug hasn't looked at this yet."])
  })

  it('says what the next search says', async () => {
    const store = await see(search(ON_ITS_WAY))
    translatePage(document.body)
    haveSearches(search({ ...ON_ITS_WAY, searchTime: at('2026-09-21'), arrivalCount: 600n }))
    await act(async () => store.set(loadSearchesAtom))
    expect(told()[1]).toBe('600 new visitors so far. Pug needs at most 1,200 for its first answer.')
  })

  // Nothing but its time tells that from no search at all.
  it('says what the first one says, which has found nothing', async () => {
    const store = await see()
    expect(large().previousElementSibling?.textContent).toBe('No ideas about this yet. To find one:')
    translatePage(document.body)
    haveSearches(search({ ...ON_ITS_WAY, finds: [], triedCount: 0n }))
    await act(async () => store.set(loadSearchesAtom))
    expect(large().previousElementSibling?.textContent).toBe('Too early to say what brings people back. Until then:')
  })

  // The reason goes to the right then.
  it('says from when on an idea can be tested, once pug has looked', async () => {
    haveIdeas(TOO_NEW)
    shown('i3')
    ideasRPC.listSearches.mockImplementation(async () => searchesAnswer([], false))
    const store = await mount()
    translatePage(document.body)
    haveSearches(search(NOBODY_YET))
    await act(async () => store.set(loadSearchesAtom))
    expect(lines()[2]).toBe('Pug can test this from Sep 27 on.')
  })
})

it('marks all of its text, and none of the customer', async () => {
  speakTestLanguage()
  const away = ['a', 'b', 'c', 'd', 'e', 'f'].map(kind => found(`${kind}_done`, Verdict.OTHER_WAY))
  const states = [
    ON_ITS_WAY,
    { arrivalCount: 300n, finds: [TAKEN] },
    {},
    { finds: [READ], triedCount: 48n },
    { finds: away },
    { finds: [PLAYED], triedCount: 48n },
  ]
  for (const state of states) {
    await see(search(state))
    expect(unmarkedTexts()).toEqual([])
  }

  ideasRPC.get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  shown('video_played', 'open')
  await see(search({ finds: [PLAYED], triedCount: 48n }))
  expect(unmarkedTexts()).toEqual([])
  ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  cleanup()
  await mount()
  expect(unmarkedTexts()).toEqual([])
})
