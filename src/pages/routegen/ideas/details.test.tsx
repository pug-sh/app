import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DeleteResponseSchema,
  type Idea,
  TestResponseSchema,
  UpdateResponseSchema,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { TIME_FROM_PARAM, TIME_TO_PARAM } from '@/hooks/use-filter-query-params'
import { COMPOSING } from '@/test/composing'
import { goal, HEADERS, have, held, inAcme } from '@/test/goals'
import {
  at,
  comparison,
  EXPORTED,
  haveEvents,
  haveIdeas,
  INVITED,
  idea,
  ideasAnswer,
  inLarge,
  large,
  mount,
  namesIn,
  reaching,
  SHARES,
  shown,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { sentence } from '@/test/sentence'
import { speak } from '@/test/speak'
import { tap } from '@/test/tap'
import { inZoneAsync } from '@/test/timezone'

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

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))

// The first one large, with everything that is known about it.
const opened = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  shown(ideas[0].id, 'open')
  return mount()
}
const see = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  shown(ideas[0].id)
  return mount()
}
const status = () => inLarge().getAllByRole('status')[0]

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveEvents()
})
afterEach(() => void vi.useRealTimers())

describe('its months', () => {
  const during = (...months: { month: string; reachedShare: number; othersReachedShare: number }[]) =>
    idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, months }) }) })
  const DECEMBER = { month: '2025-12', reachedShare: 0.35, othersReachedShare: 0.28 }
  const AUGUST = { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.055 }

  it('stand one below the other, with as many digits as the rarest of all shares needs', async () => {
    await opened(during(DECEMBER, AUGUST))
    const table = within(screen.getByRole('table', { name: 'Month by month' }))
    expect(table.getAllByRole('row').map(({ children }) => [...children].map(each => each.textContent))).toEqual([
      ['Month', 'Did it', 'Others like them'],
      ['December 2025', '35.0%', '28.0%'],
      ['August', '33.0%', '5.5%'],
    ])
    expect(screen.getByText(/^Of those who did this, 34\.0% came back/)).toBeTruthy()
  })

  it('start with a capital letter, since each stands alone', async () => {
    speak('ru')
    await opened(during(DECEMBER, AUGUST))
    expect(screen.getAllByRole('rowheader').map(({ textContent }) => textContent)).toEqual([
      'Декабрь 2025 г.',
      'Август',
    ])
  })

  // Without a year Chinese has a month in words, which would stand under the digits of the year before.
  it('are all in digits in Chinese', async () => {
    speak('zh')
    await opened(during(DECEMBER, AUGUST))
    expect(screen.getAllByRole('rowheader').map(({ textContent }) => textContent)).toEqual(['2025年12月', '8月'])
  })

  it('are left out where there is a single one, which is all there is', async () => {
    await opened(during(AUGUST))
    expect(screen.queryByRole('table')).toBeNull()
  })

  it.each([
    [Verdict.NEEDS_MORE_PEOPLE, 'With so few, any difference could be chance.'],
    [Verdict.CANNOT_TELL, /^Those who did this came back no more often than others like them/],
  ])('and every number stay away where they would look like an answer: %s', async (verdict, why) => {
    const unanswered = test(verdict, { comparison: { ...SHARES, neededCount: 900n, months: [DECEMBER, AUGUST] } })
    await opened(idea({ ...WAITING, test: unanswered }), INVITED)
    expect(inLarge().queryByText(/\d%/)).toBeNull()
    expect(inLarge().queryByRole('table')).toBeNull()
    expect(inLarge().getByText(why)).toBeTruthy()
  })
})

// Or nobody could tell whether those shares are high.
describe('how many get there whatever they do', () => {
  const TO_PAID = reaching({ kind: 'paid' })
  const said = (text: RegExp) => inLarge().queryByText(sentence(text))?.textContent

  it('is a share of all who came', async () => {
    await opened(INVITED)
    expect(said(/^Of all new people/)).toBe('Of all new people, 22% come back in their second week.')

    cleanup()
    await opened(idea({ ...INVITED, outcome: TO_PAID }))
    expect(said(/^Of all visits/)).toBe('Of all visits, 22% reach paid.')
  })

  it('has as many digits as the other shares, and gives them as many as it needs', async () => {
    const rare = { comparison: SHARES, arrivalCount: 10_000n, reachedCount: 44n }
    await opened(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, rare) }))
    expect(said(/^Of all new people/)).toBe('Of all new people, 0.44% come back in their second week.')
    expect(said(/^Of those who did this/)).toBe(
      'Of those who did this, 34.00% came back. Of others like them, 27.00% did.',
    )
  })

  it('is a count where too few came', async () => {
    const few = { arrivalCount: 84n, reachedCount: 6n, comparison: { didCount: 12n, neededCount: 90n } }
    const waiting = { ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, few) }
    await opened(idea(waiting))
    expect(said(/^Of the 84/)).toBe('Of the 84 new people since Jun 22, 6 came back in their second week.')

    cleanup()
    await opened(idea({ ...waiting, outcome: TO_PAID }))
    expect(said(/^Of the 84/)).toBe('Of the 84 visits since Jun 22, 6 reached “paid”.')
  })

  // What keeps them from an answer is said above.
  it('is left out where nobody counts', async () => {
    const nobody = { arrivalCount: 0n, reachedCount: 0n, countingStartTime: at('2026-09-12') }
    await opened(idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, nobody) }))
    expect(said(/^(Of (all|the)|No new person)/)).toBeUndefined()
  })
})

describe('its links', () => {
  // When the time of a link to Events starts and ends.
  const timeIn = (param: string, { searchParams }: URL) => new Date(Number(searchParams.get(param))).toISOString()
  const startsAt = (url: URL) => timeIn(TIME_FROM_PARAM, url).slice(0, 10)
  const endsAt = (url: URL) => timeIn(TIME_TO_PARAM, url)
  const toEvents = () => new URL(screen.getByRole<HTMLAnchorElement>('link', { name: 'See events' }).href)

  it('lead to everyone who did it, over the time its test looked at', async () => {
    await inZoneAsync('UTC', async () => void (await opened(INVITED)))
    const [insights, events, people] = ['Open in Insights', 'See events', 'See people'].map(
      name => new URL(screen.getByRole<HTMLAnchorElement>('link', { name }).href),
    )
    expect([insights, events, people].map(({ pathname }) => pathname)).toEqual([
      '/p/p1/insights',
      '/p/p1/events',
      '/p/p1/profiles',
    ])
    for (const { search } of [insights, events, people]) expect(decodeURIComponent(search)).toContain('friend_invited')
    // A chart leaves out who has no cookies unless it is asked.
    expect(insights.searchParams.get('cookieless')).toBe('1')
    // The day on which its first ones came.
    expect([events, people].map(startsAt)).toEqual(['2026-06-22', '2026-06-22'])
  })

  // The two lists share a switch, which can be on from before.
  it.each(['See events', 'See people'])('list no bots, since an idea counts none: %s', async name => {
    const store = inAcme()
    store.set(includeBotsAtom, true)
    haveIdeas(INVITED)
    shown('i1', 'open')
    await mount(store)
    fireEvent.click(screen.getByRole('link', { name }))
    expect(store.get(includeBotsAtom)).toBe(false)
  })

  // Its own test hasn't said since when there are people.
  it('lead there before a test too', async () => {
    await inZoneAsync('UTC', async () => void (await opened(UNTESTED)))
    expect(startsAt(toEvents())).toBe('2026-08-22')
  })

  // A test looks at whole days of the project. Whoever can come back has a second week behind them by then.
  const TO_PAID = idea({ ...INVITED, outcome: reaching({ kind: 'paid' }) })
  // Half past one in the night of September 21 there.
  const BY_NIGHT = test(Verdict.HOLDS_UP, { testTime: timestampFromDate(new Date('2026-09-20T20:00:00Z')) })
  it.each([
    ['two weeks earlier for coming back', '', INVITED, '2026-09-05T23:59:59.999Z'],
    ['the day before for the same day', '', TO_PAID, '2026-09-19T23:59:59.999Z'],
    ["the project's own day", 'Asia/Kolkata', idea({ ...TO_PAID, test: BY_NIGHT }), '2026-09-20T18:29:59.999Z'],
    ['a day in UTC where the browser has no such zone', 'Mars/Olympus', TO_PAID, '2026-09-19T23:59:59.999Z'],
  ])('lead no further than the last day its test looked at: %s', async (_, reportingTimezone, each, last) => {
    const store = inAcme()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Acme', reportingTimezone }))
    haveIdeas(each)
    shown(each.id, 'open')
    await mount(store)
    expect(endsAt(toEvents())).toBe(last)
  })

  it('are left out for what only bots do', async () => {
    await opened(idea({ ...UNTESTED, event: { kind: 'crawler_request' }, outcome: reaching({ kind: 'paid' }) }))
    expect(screen.queryByRole('link')).toBeNull()
  })
})

const tooSlow = new ConnectError('too slow', Code.ResourceExhausted)
const OLD = idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at('2026-09-18') }) })

describe('testing', () => {
  it('shows an idea being tested, and then what was found', async () => {
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await see(UNTESTED)
    const said = status()
    expect(said.textContent).toBe('Not tested yetPug does it tonight.')
    await press('Test now')
    expect(said.textContent).toBe('TestingThis can take up to a minute.')
    // The button that had the focus is gone.
    expect(document.activeElement).toBe(large())

    const found = idea({ ...UNTESTED, test: test(Verdict.HOLDS_UP, { comparison: SHARES }) })
    haveIdeas(found)
    await tested.land(create(TestResponseSchema, { idea: found }))
    // The same element, or a screen reader would say nothing.
    expect(said.isConnected).toBe(true)
    expect(said.textContent).toBe('45 of 100 do it now.')
    expect(inLarge().getByText(/^Try this next/)).toBeTruthy()
  })

  it('says when an idea could not be tested, and tries again', async () => {
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    await see(UNTESTED)
    await press('Test now')
    expect(status().textContent).toBe("Couldn't be testedPug tries again tonight.")

    ideasRPC.test.mockReturnValue(held().call)
    await press('Try again')
    expect(ideasRPC.test).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Testing')).toBeTruthy()
  })

  // An idea can be about something that is a goal from the start.
  it('has a button for an idea that is a goal too, as long as it has no test', async () => {
    have(goal({ id: 'g9', displayName: 'Tour', event: UNTESTED.event }))
    await see(UNTESTED)
    expect(large().textContent).toBe('Tour')
    expect(button('Test now')).toBeTruthy()
  })

  it('promises no night where nobody runs the nightly job', async () => {
    ideasRPC.list.mockImplementation(async () => ideasAnswer([UNTESTED], { nightlyTestTime: at('2026-09-10') }))
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    shown('i4')
    await mount()
    expect(status().textContent).toBe('Not tested yet')
    await press('Test now')
    expect(status().textContent).toBe("Couldn't be tested")
  })

  it('says when a new test is done, beside the button that was pressed', async () => {
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await opened(OLD)
    const numbers = screen.getByText(/^Of those who did this, 34% came back/)
    await press('Test again')
    expect(screen.queryByText('Tested just now.')).toBeNull()

    haveIdeas(INVITED)
    await tested.land(create(TestResponseSchema, { idea: INVITED }))
    expect(screen.getByText('Tested just now.')).toBeTruthy()
    expect(button('Test again')).toBeTruthy()
    // In an element of their own, since a page translator keeps the words that stood there before.
    expect(numbers.isConnected).toBe(false)
  })

  it('offers a new test only for an old one, and keeps its numbers when that fails', async () => {
    await opened(EXPORTED, OLD)
    expect(screen.queryByRole('button', { name: 'Test again' })).toBeNull()

    cleanup()
    await opened(OLD, EXPORTED)
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    await press('Test again')
    expect(screen.getByText(/^Couldn't be tested again\./)).toBeTruthy()
    expect(inLarge().getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
    expect(button('Try again')).toBeTruthy()
  })

  // A server that was updated this morning hasn't had a night yet.
  it('says beside it when Pug tests nothing at night, once a night has been missed', async () => {
    const since = async (createTime: ReturnType<typeof at>) => {
      const old = idea({ ...OLD, createTime })
      ideasRPC.list.mockImplementation(async () => ideasAnswer([old], { nightlyTestTime: undefined }))
      shown('i1', 'open')
      await mount()
      const says = !!screen.queryByText(/^Pug hasn't tested ideas at night lately/)
      cleanup()
      return says
    }
    expect(await since(at('2026-09-18'))).toBe(true)
    expect(await since(at('2026-09-20'))).toBe(false)
  })

  // The page names that day, so somebody comes back on it.
  it('offers a new test from the day on which the first ones count, however new the last one is', async () => {
    const init = { arrivalCount: 0n, countingStartTime: at('2026-09-07'), testTime: at('2026-09-21') }
    const early = idea({ ...UNTESTED, test: test(Verdict.NEEDS_MORE_PEOPLE, init) })
    await inZoneAsync('UTC', async () => {
      await see(early)
      expect(status().textContent).toMatch(/can be tested from Sep 22 on/)
      expect(screen.queryByRole('button', { name: 'Test again' })).toBeNull()

      cleanup()
      vi.setSystemTime(new Date('2026-09-22T06:00:00Z'))
      await see(early)
      expect(status().textContent).toBe('Tested too early')
      expect(button('Test again')).toBeTruthy()
    })
  })

  // A newer one of another idea shows that somebody counts now.
  it.each([
    ['the first ones count', { countingStartTime: at('2026-09-05') }],
    ['visitors from an earlier time were sent', { countingStartTime: at('2026-09-12') }],
    ['visitors accept cookies', { cookielessCount: 900n }],
  ])('says that a test came too early where %s since', async (_, init) => {
    const before = { arrivalCount: 0n, testTime: at('2026-09-19'), ...init }
    await see(idea({ ...UNTESTED, test: test(Verdict.NEEDS_MORE_PEOPLE, before) }), INVITED)
    expect(status().textContent).toBe('Tested too early')
    expect(button('Test again')).toBeTruthy()
  })

  it('says so in Chinese without a space between the sentences', async () => {
    speak('zh')
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    await opened(OLD, EXPORTED)
    await press('重新验证')
    expect(screen.getByText('无法重新验证。Pug 今晚会再试一次。')).toBeTruthy()
  })
})

// A browser's translation puts an element of its own where each text was, and what React does to that text after it is
// not seen.
describe('on a page that a browser has translated', () => {
  it('says how far a test is', async () => {
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await see(UNTESTED)
    const said = status()
    translatePage(document.body)

    await press('Test now')
    expect(said.textContent).toBe('TestingThis can take up to a minute.')
    await tested.fail(tooSlow)
    expect(said.textContent).toBe("Couldn't be testedPug tries again tonight.")
  })

  it('says how another test went, and nothing of the one before it', async () => {
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    await opened(OLD)
    translatePage(document.body)
    await press('Test again')
    expect(button('Try again')).toBeTruthy()

    translatePage(document.body)
    ideasRPC.test.mockResolvedValue(create(TestResponseSchema, { idea: INVITED }))
    haveIdeas(INVITED)
    await press('Try again')
    expect(button('Test again').nextElementSibling?.textContent).toBe('Tested just now.')
  })

  // The words that it had before would stay beside the name.
  it('calls it by the name that it gets', async () => {
    await opened(EXPORTED, INVITED)
    await press('Rename')
    translatePage(document.body)
    const renamed = idea({ ...EXPORTED, displayName: 'Took it along' })
    ideasRPC.update.mockResolvedValue(create(UpdateResponseSchema, { idea: renamed }))
    haveIdeas(renamed, INVITED)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Took it along' } })
    await press('Save')
    expect(large().textContent).toBe('Took it along')
    expect(namesIn('Not worth pushing')).toEqual(['Took it along'])
  })

  it('says what to do about it once that is known', async () => {
    const found = idea({ ...UNTESTED, test: test(Verdict.HOLDS_UP, { comparison: SHARES }) })
    ideasRPC.test.mockResolvedValue(create(TestResponseSchema, { idea: found }))
    await see(UNTESTED)
    translatePage(document.body)
    haveIdeas(found)
    await press('Test now')
    expect(large().previousElementSibling?.textContent).toBe('Try this next: get more new visitors to do this')
    expect(button('How does Pug know?')).toBeTruthy()
  })

  it('asks before an idea is deleted', async () => {
    await opened(INVITED)
    translatePage(document.body)
    await press('Delete')
    expect(button('Delete?')).toBeTruthy()
  })
})

describe('changing it', () => {
  it('gives it a name in its place', async () => {
    await opened(INVITED)
    await press('Rename')
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
    expect(document.activeElement).toBe(name)

    const renamed = idea({ ...INVITED, displayName: 'Invited a friend' })
    ideasRPC.update.mockResolvedValue(create(UpdateResponseSchema, { idea: renamed }))
    haveIdeas(renamed)
    fireEvent.change(name, { target: { value: ' Invited  a friend ' } })
    await act(async () => fireEvent.submit(name.closest('form') as HTMLFormElement))

    expect(ideasRPC.update).toHaveBeenCalledExactlyOnceWith({ id: 'i1', displayName: 'Invited a friend' }, HEADERS)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(button('Rename'))
    expect(large().textContent).toBe('Invited a friend')
    expect(screen.getByText('friend_invited')).toBeTruthy()
  })

  it('keeps its name when that is not changed, or dropped with Escape', async () => {
    await opened(idea({ ...INVITED, displayName: 'Invited' }))
    await press('Rename')
    await press('Save')
    expect(screen.queryByRole('textbox')).toBeNull()

    await press('Rename')
    const name = screen.getByRole('textbox')
    fireEvent.change(name, { target: { value: 'Something else' } })
    fireEvent.keyDown(name, { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(large().textContent).toBe('Invited')
    expect(ideasRPC.update).not.toHaveBeenCalled()
  })

  // An input method has an Escape of its own.
  it.each(COMPOSING)('goes on at an Escape while %s', async (_, key) => {
    await opened(INVITED)
    await press('Rename')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', ...key })
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('takes its name away when that is emptied, and says why a name was refused', async () => {
    await opened(idea({ ...INVITED, displayName: 'Invited' }))
    ideasRPC.update.mockRejectedValueOnce(new ConnectError('no', Code.Unavailable))
    await press('Rename')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } })
    await press('Save')
    expect(ideasRPC.update).toHaveBeenCalledExactlyOnceWith({ id: 'i1', displayName: '' }, HEADERS)
    // What was typed stays for another try.
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('')
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  // It goes, and what is said in its place goes with it.
  it('says so above the page when somebody else has deleted it', async () => {
    const said = vi.spyOn(toast, 'error').mockReturnValue('')
    await opened(INVITED, EXPORTED)
    await press('Rename')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Invited' } })
    ideasRPC.update.mockRejectedValue(refusedBecause('IDEA_NOT_FOUND', Code.NotFound))
    haveIdeas(EXPORTED)
    await press('Save')

    expect(screen.queryByText('Friend invited')).toBeNull()
    expect(said.mock.calls.map(([text]) => text)).toEqual(['This idea was deleted.'])
  })

  // A finger doesn't leave the button as a mouse does.
  it('stops asking to delete it once something else is tapped', async () => {
    await opened(INVITED)
    await press('Delete')
    expect(button('Delete?')).toBeTruthy()

    tap(screen.getByRole('heading', { name: 'Ideas' }))
    expect(button('Delete')).toBeTruthy()
  })

  it('asks before it is deleted, and goes on with what is large then', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await opened(INVITED, idea({ ...INVITED, id: 'i9', event: { kind: 'list_shared' } }))
    await press('Delete')
    expect(ideasRPC.delete).not.toHaveBeenCalled()
    fireEvent.blur(button('Delete?'))
    expect(button('Delete')).toBeTruthy()

    haveIdeas(idea({ ...INVITED, id: 'i9', event: { kind: 'list_shared' } }))
    await press('Delete')
    await press('Delete?')
    expect(ideasRPC.delete).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
    expect(large().textContent).toBe('List shared')
    expect(document.activeElement).toBe(large())
    expect(window.location.search).toBe('')
  })

  // The page would otherwise go back to what somebody had looked at before.
  it('stays with what it was about when it is deleted', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    const aboutPaid = (id: string) => idea({ ...INVITED, id, outcome: reaching({ kind: 'paid' }) })
    await opened(aboutPaid('i8'), aboutPaid('i9'), INVITED)
    haveIdeas(aboutPaid('i9'), INVITED)
    await press('Delete')
    await press('Delete?')
    expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Paid')
  })

  it('has a new one to write when it was the last', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await opened(INVITED)
    haveIdeas()
    await press('Delete')
    await press('Delete?')
    expect(large().textContent).toBe('What do you think brings people back?')
    expect(document.activeElement).toBe(large())
  })

  // Goals keeps what is open there in the same place.
  it('leaves the address of another page alone that was opened by then', async () => {
    const gone = held()
    ideasRPC.delete.mockReturnValue(gone.call)
    await opened(INVITED)
    await press('Delete')
    await press('Delete?')
    cleanup()
    window.history.replaceState(null, '', '/p/p1/goals?open=g1')
    await gone.land(create(DeleteResponseSchema))
    expect(window.location.search).toBe('?open=g1')
  })

  it('leaves who has gone on to another idea by then where they are', async () => {
    const gone = held()
    ideasRPC.delete.mockReturnValue(gone.call)
    await opened(INVITED, EXPORTED)
    await press('Delete')
    await press('Delete?')
    await press('Report exported')
    haveIdeas(EXPORTED)
    await gone.land(create(DeleteResponseSchema))
    expect(large().textContent).toBe('Report exported')
    expect(window.location.search).toBe('?open=i2')
  })

  it('stays when it could not be deleted', async () => {
    ideasRPC.delete.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await opened(INVITED)
    await press('Delete')
    await press('Delete?')
    expect(button('Delete')).toBeTruthy()
    expect(large().textContent).toBe('Friend invited')
  })
})
