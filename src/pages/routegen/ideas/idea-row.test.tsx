import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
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
  haveIdeas,
  INVITED,
  idea,
  ideasAnswer,
  mount,
  reaching,
  SHARES,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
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

const NOW = new Date('2026-09-21T12:00:00Z')
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
// Each idea has a body of its own.
const row = (name: string) => within(screen.getByText(name).closest('tbody') as HTMLElement)
const isOpen = (name: string) => button(name).getAttribute('aria-expanded')

const see = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  return mount()
}
const opened = async (...ideas: Idea[]) => {
  window.history.replaceState(null, '', `/p/p1/ideas?open=${ideas[0].id}`)
  return see(...ideas)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(NOW)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})
afterEach(() => {
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
})

// When the time of a link to Events starts and ends.
const timeIn = (param: string, { searchParams }: URL) => new Date(Number(searchParams.get(param))).toISOString()
const startsAt = (url: URL) => timeIn(TIME_FROM_PARAM, url).slice(0, 10)
const endsAt = (url: URL) => timeIn(TIME_TO_PARAM, url)
const toEvents = () => new URL(screen.getByRole<HTMLAnchorElement>('link', { name: 'See events' }).href)

describe('opening a row', () => {
  it('works anywhere on it, and is in the address', async () => {
    await see(INVITED, EXPORTED)
    fireEvent.click(row('friend_invited').getByText('34%'))
    expect(isOpen('friend_invited')).toBe('true')
    expect(window.location.search).toBe('?open=i1')

    fireEvent.click(button('report_exported'))
    expect(window.location.search).toBe('?open=i1%2Ci2')
    fireEvent.click(button('friend_invited'))
    expect(isOpen('friend_invited')).toBe('false')
    expect(window.location.search).toBe('?open=i2')
  })

  it('is not done by another button in it', async () => {
    ideasRPC.test.mockReturnValue(held().call)
    await see(UNTESTED)
    await press('Test now')
    expect(isOpen('tour_finished')).toBe('false')
  })

  it('is not done by selecting some of its text, except on its name', async () => {
    await see(INVITED)
    const share = row('friend_invited').getByText('34%')
    window.getSelection()?.selectAllChildren(share)
    fireEvent.click(share)
    expect(isOpen('friend_invited')).toBe('false')

    fireEvent.click(button('friend_invited'))
    expect(isOpen('friend_invited')).toBe('true')
  })

  it('is as the address has it', async () => {
    await opened(INVITED, EXPORTED)
    expect(isOpen('friend_invited')).toBe('true')
    expect(isOpen('report_exported')).toBe('false')
    expect(screen.getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
  })

  // A goal leads to the idea about it, wherever that stands. Back finds several open, and none of them is meant.
  it('comes into sight when a link leads to it alone', async () => {
    const shown: unknown[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, how) {
      shown.push([(this as HTMLElement).dataset.idea, how])
    })
    await opened(EXPORTED, INVITED)
    expect(shown).toEqual([['i2', { block: 'nearest' }]])

    cleanup()
    window.history.replaceState(null, '', '/p/p1/ideas?open=i1,i2')
    await see(INVITED, EXPORTED)
    expect(shown).toHaveLength(1)
  })

  it('shows the months under the numbers they are a part of', async () => {
    const month = (month: string, reachedShare: number, othersReachedShare: number) => ({
      month,
      reachedShare,
      othersReachedShare,
    })
    const months = [month('2025-12', 0.35, 0.28), month('2026-08', 0.33, 0.055)]
    await opened(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, months }) }) }))

    const table = within(screen.getByRole('table', { name: 'Month by month' }))
    // With as many digits as the rarest of all of them needs.
    expect(
      table.getAllByRole('row').map(({ children }) => [...children].slice(0, 3).map(each => each.textContent)),
    ).toEqual([
      ['December 2025', '35.0%', '28.0%'],
      ['August', '33.0%', '5.5%'],
    ])
    expect(row('friend_invited').getAllByText('34.0%')[0]).toBeTruthy()
  })

  it('starts a month with a capital letter, since it stands alone', async () => {
    speak('ru')
    const months = ['2025-12', '2026-08'].map(month => ({ month, reachedShare: 0.33, othersReachedShare: 0.26 }))
    await opened(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, months }) }) }))
    expect(screen.getAllByRole('rowheader').map(({ textContent }) => textContent)).toEqual([
      'Декабрь 2025 г.',
      'Август',
    ])
  })

  // Without a year Chinese has a month in words, which would stand under the digits of the year before.
  it('writes every month in digits in Chinese', async () => {
    speak('zh')
    const months = ['2025-12', '2026-08'].map(month => ({ month, reachedShare: 0.33, othersReachedShare: 0.26 }))
    await opened(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, months }) }) }))
    expect(screen.getAllByRole('rowheader').map(({ textContent }) => textContent)).toEqual(['2025年12月', '8月'])
  })

  it('leaves out a single month, which is all there is', async () => {
    const months = [{ month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 }]
    await opened(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, months }) }) }))
    expect(screen.queryByRole('table', { name: 'Month by month' })).toBeNull()
  })

  it('leads to everyone who did it, over the time its test looked at', async () => {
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
  it.each(['See events', 'See people'])('lists no bots, since an idea counts none: %s', async name => {
    const store = inAcme()
    store.set(includeBotsAtom, true)
    window.history.replaceState(null, '', '/p/p1/ideas?open=i1')
    haveIdeas(INVITED)
    await mount(store)
    fireEvent.click(screen.getByRole('link', { name }))
    expect(store.get(includeBotsAtom)).toBe(false)
  })

  // Its own test hasn't said since when there are people.
  it('leads there before a test too', async () => {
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
  ])('leads no further than the last day its test looked at: %s', async (_, reportingTimezone, each, last) => {
    const store = inAcme()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Acme', reportingTimezone }))
    window.history.replaceState(null, '', `/p/p1/ideas?open=${each.id}`)
    haveIdeas(each)
    await mount(store)
    expect(endsAt(toEvents())).toBe(last)
  })
})

describe('testing', () => {
  it('shows an idea being tested, and then what was found', async () => {
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await see(UNTESTED)
    expect(screen.getByText('Not tested yet')).toBeTruthy()
    expect(screen.getByText('Pug does it tonight.')).toBeTruthy()
    await press('Test now')

    const status = row('tour_finished').getByRole('status')
    expect(status.textContent).toBe('TestingThis can take up to a minute.')
    // Only the one that opens it is left, so the focus goes there.
    expect(row('tour_finished').getAllByRole('button')).toEqual([document.activeElement])

    const found = idea({ ...UNTESTED, test: test(Verdict.HOLDS_UP, { comparison: SHARES }) })
    haveIdeas(found)
    await tested.land(create(TestResponseSchema, { idea: found }))
    // The same element, or a screen reader would say nothing.
    expect(status.isConnected).toBe(true)
    expect(status.textContent).toMatch(/^Holds up/)
  })

  it('says when an idea could not be tested, and tries again', async () => {
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    await see(UNTESTED)
    await press('Test now')
    expect(row('tour_finished').getByRole('status').textContent).toBe("Couldn't be testedPug tries again tonight.")

    ideasRPC.test.mockReturnValue(held().call)
    await press('Try again')
    expect(ideasRPC.test).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Testing')).toBeTruthy()
  })

  // An idea can be about something that is a goal from the start.
  it('has a button for an idea that is a goal too, as long as it has no test', async () => {
    have(goal({ id: 'g9', displayName: 'Tour', event: UNTESTED.event }))
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    await see(UNTESTED)
    await press('Test now')

    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await press('Try again')
    const found = idea({ ...UNTESTED, test: test(Verdict.ONLY_KEEN, { comparison: SHARES }) })
    haveIdeas(found)
    await tested.land(create(TestResponseSchema, { idea: found }))
    expect(row('tour_finished').getByRole('link', { name: 'Is a goal' })).toBeTruthy()
  })

  it('promises no night where nobody runs the nightly job', async () => {
    ideasRPC.list.mockImplementation(async () => ideasAnswer([UNTESTED], { nightlyTestTime: at('2026-09-10') }))
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    await mount()
    expect(screen.queryByText(/tonight/)).toBeNull()
    await press('Test now')
    expect(screen.getByText("Couldn't be tested")).toBeTruthy()
    expect(screen.queryByText(/tonight/)).toBeNull()
  })

  it('says when a new test is done, beside the button that was pressed', async () => {
    const old = idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at('2026-09-18') }) })
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await opened(old)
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
    const old = idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at('2026-09-18') }) })
    window.history.replaceState(null, '', '/p/p1/ideas?open=i1,i2')
    await see(old, EXPORTED)
    expect(screen.getAllByRole('button', { name: 'Test again' })).toHaveLength(1)

    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    await press('Test again')
    expect(screen.getByText(/^Couldn't be tested again\./)).toBeTruthy()
    expect(row('friend_invited').getByText('Holds up')).toBeTruthy()
    expect(button('Try again')).toBeTruthy()
  })

  // The page names that day, so somebody comes back on it.
  it('offers a new test from the day on which the first ones count, however new the last one is', async () => {
    const init = { arrivalCount: 0n, countingStartTime: at('2026-09-07'), testTime: at('2026-09-21') }
    const early = idea({ ...UNTESTED, test: test(Verdict.NEEDS_MORE_PEOPLE, init) })
    await inZoneAsync('UTC', async () => {
      await opened(early)
      expect(screen.getByText("Can't be tested yet")).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Test again' })).toBeNull()

      cleanup()
      vi.setSystemTime(new Date('2026-09-22T06:00:00Z'))
      await opened(early)
      expect(screen.getByText(/can be tested from Sep 22 on/)).toBeTruthy()
      expect(screen.getByText('Tested too early')).toBeTruthy()
      expect(button('Test again')).toBeTruthy()
    })
  })

  // The note over all the ideas goes by the latest test, so it doesn't explain this one any more.
  it.each([
    ['the first ones count', { countingStartTime: at('2026-09-05') }],
    ['visitors from an earlier time were sent', { countingStartTime: at('2026-09-12') }],
    ['visitors accept cookies', { cookielessCount: 900n }],
  ])('says that a test came too early where %s since, as a newer one of another idea shows', async (_, init) => {
    const before = { arrivalCount: 0n, testTime: at('2026-09-19'), ...init }
    await opened(idea({ ...UNTESTED, test: test(Verdict.NEEDS_MORE_PEOPLE, before) }), INVITED)
    expect(screen.queryByText(/^Pug /)).toBeNull()
    expect(row('tour_finished').getByText('Tested too early')).toBeTruthy()
    expect(button('Test again')).toBeTruthy()
  })

  it('says so in Chinese without a space between the sentences', async () => {
    speak('zh')
    const old = idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at('2026-09-18') }) })
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    window.history.replaceState(null, '', '/p/p1/ideas?open=i1')
    await see(old, EXPORTED)
    await press('重新验证')
    expect(screen.getByText('无法重新验证。Pug 今晚会再试一次。')).toBeTruthy()
  })
})

// A browser's translation puts an element of its own where each text was, and what React does to that text after it is
// not seen.
describe('on a page that a browser has translated', () => {
  const tooSlow = new ConnectError('too slow', Code.ResourceExhausted)

  it('says how far a test is', async () => {
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    await see(UNTESTED)
    const status = row('tour_finished').getByRole('status')
    translatePage(document.body)

    await press('Test now')
    expect(status.textContent).toBe('TestingThis can take up to a minute.')
    await tested.fail(tooSlow)
    expect(status.textContent).toBe("Couldn't be testedPug tries again tonight.")
  })

  it('says how another test went, and nothing of the one before it', async () => {
    const old = idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at('2026-09-18') }) })
    ideasRPC.test.mockRejectedValueOnce(tooSlow)
    await opened(old)
    translatePage(document.body)
    await press('Test again')
    expect(button('Try again')).toBeTruthy()

    translatePage(document.body)
    ideasRPC.test.mockResolvedValue(create(TestResponseSchema, { idea: INVITED }))
    haveIdeas(INVITED)
    await press('Try again')
    expect(button('Test again').nextElementSibling?.textContent).toBe('Tested just now.')
  })

  it('asks before an idea is deleted', async () => {
    await opened(INVITED)
    translatePage(document.body)
    await press('Delete')
    expect(button('Delete?')).toBeTruthy()
  })
})

describe('an open idea', () => {
  it('can be renamed in its place', async () => {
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
    // What people do stands below the name.
    expect(screen.getByText('Invited a friend')).toBeTruthy()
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
    expect(screen.getByText('Invited')).toBeTruthy()
    expect(ideasRPC.update).not.toHaveBeenCalled()
  })

  // An input method has an Escape of its own.
  it.each(COMPOSING)('goes on being renamed at an Escape while %s', async (_, key) => {
    await opened(INVITED)
    await press('Rename')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', ...key })
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('loses its name when that is emptied, and says why a name was refused', async () => {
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

  // Its row goes, and what is said in the row goes with it.
  it('says so above the page when somebody else has deleted it', async () => {
    const said = vi.spyOn(toast, 'error').mockReturnValue('')
    await opened(INVITED, EXPORTED)
    await press('Rename')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Invited' } })
    ideasRPC.update.mockRejectedValue(refusedBecause('IDEA_NOT_FOUND', Code.NotFound))
    haveIdeas(EXPORTED)
    await press('Save')

    expect(screen.queryByText('friend_invited')).toBeNull()
    expect(said.mock.calls.map(([text]) => text)).toEqual(['This idea was deleted.'])
  })

  // A finger doesn't leave the button as a mouse does.
  it('stops asking once something else is tapped', async () => {
    await opened(INVITED)
    await press('Delete')
    expect(button('Delete?')).toBeTruthy()

    tap(screen.getByRole('heading', { name: 'Ideas' }))
    expect(button('Delete')).toBeTruthy()
  })

  it('asks before it is deleted, and hands the focus on', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await opened(INVITED, EXPORTED)
    await press('Delete')
    expect(ideasRPC.delete).not.toHaveBeenCalled()
    fireEvent.blur(button('Delete?'))
    expect(button('Delete')).toBeTruthy()

    haveIdeas(EXPORTED)
    await press('Delete')
    await press('Delete?')
    expect(ideasRPC.delete).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
    expect(screen.queryByText('friend_invited')).toBeNull()
    expect(document.activeElement).toBe(button('report_exported'))
  })

  it('hands the focus to New idea when it was the last one', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await opened(INVITED)
    haveIdeas()
    await press('Delete')
    await press('Delete?')
    expect(document.activeElement).toBe(button('New idea'))
  })

  it('stays when it could not be deleted', async () => {
    ideasRPC.delete.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await opened(INVITED)
    await press('Delete')
    await press('Delete?')
    expect(button('Delete')).toBeTruthy()
    expect(isOpen('friend_invited')).toBe('true')
  })
})

it.each([
  ['Needs more people', Verdict.NEEDS_MORE_PEOPLE, 'With so few, any difference could be chance.'],
  ["Can't tell", Verdict.CANNOT_TELL, /^Those who did this came back no more often than others like them/],
])('shows no numbers that would look like an answer beside "%s"', async (label, verdict, why) => {
  const months = [
    { month: '2026-07', reachedShare: 0.35, othersReachedShare: 0.28 },
    { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 },
  ]
  const unanswered = test(verdict, { comparison: { ...SHARES, neededCount: 900n, months } })
  await opened(idea({ ...WAITING, test: unanswered }), INVITED)
  const waiting = row('theme_changed')
  expect(waiting.getByText(label)).toBeTruthy()
  expect(waiting.queryByText(/\d%/)).toBeNull()
  expect(waiting.queryByRole('table')).toBeNull()
  expect(waiting.getByText(why)).toBeTruthy()
})

it('lists what an event is about as Chinese does', async () => {
  speak('zh')
  const about = { source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS }
  const filters = [
    { ...about, property: 'lesson', value: 'Intro' },
    { ...about, property: 'plan', value: 'pro' },
  ]
  await see(idea({ ...INVITED, event: { kind: 'lesson_started', filters } }))
  expect(screen.getByText('lesson_started、lesson Intro、plan pro')).toBeTruthy()
})

it('leads nowhere for what only bots do', async () => {
  await opened(idea({ ...UNTESTED, event: { kind: 'crawler_request' }, outcome: reaching({ kind: 'paid' }) }))
  expect(screen.queryByRole('link')).toBeNull()
})
