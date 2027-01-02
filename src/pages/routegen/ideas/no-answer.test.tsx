import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Idea, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { CALL, have } from '@/test/goals'
import {
  at,
  attempt,
  EXPORTED,
  haveIdeas,
  INVITED,
  idea,
  ideasAnswer,
  large,
  mount,
  namesIn,
  reaching,
  SHARES,
  test,
  UNTESTED,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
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

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})
afterEach(() => void vi.useRealTimers())

// What stands in the place of something to try, line by line.
const read = async (ideas: Idea[], nightly = true) => {
  cleanup()
  const nightlyTestTime = nightly ? at('2026-09-20') : undefined
  ideasRPC.list.mockImplementation(async () => ideasAnswer(ideas, { nightlyTestTime }))
  await mount()
  return [...(large().parentElement?.querySelectorAll('h2, p') ?? [])].map(({ textContent }) =>
    textContent?.replace(/\s+/g, ' ').trim(),
  )
}
const waiting = (init: Parameters<typeof test>[1], id = 'w') =>
  idea({
    id,
    event: { kind: `did_${id}` },
    test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 0n, reachedCount: 0n, ...init }),
  })

const EARLY = 'Too early to say what brings people back'
const EVERY_NIGHT = 'Pug tests your ideas again every night, and answers once there are enough.'

it('counts what it has tested where none of that is worth trying', async () => {
  const held = idea({ ...EXPORTED, id: 'i8', event: { kind: 'list_sorted' } })
  expect(await read([EXPORTED])).toEqual([
    'Nothing stands out yet',
    "Pug tested 1 thing that people do here. It isn't worth trying so far.",
  ])
  expect(await read([EXPORTED, held, UNTESTED, waiting({})])).toEqual([
    'Nothing stands out yet',
    'Pug tested 2 things that people do here. None of them is worth trying so far.',
  ])
  expect(namesIn('Not worth pushing')).toHaveLength(2)
})

// "Nothing stands out" beside "It looks like this works" would contradict itself.
it('says that nothing else stands out where something was tried', async () => {
  const before = (each: Idea, result: TryResult) =>
    idea({ ...each, tries: [attempt({ endTime: at('2026-09-10'), result })] })
  expect(await read([before(INVITED, TryResult.WORKS)])).toEqual(['Nothing else stands out yet'])
  // What was tried says by itself what came of it.
  const other = idea({ ...EXPORTED, id: 'i8', event: { kind: 'list_sorted' } })
  expect(await read([before(EXPORTED, TryResult.DID_NOT_HELP), other])).toEqual([
    'Nothing else stands out yet',
    "Pug tested 1 thing that people do here. It isn't worth trying so far.",
  ])
})

// It may be worth trying.
it.each(['CANNOT_TELL', 'NOT_THROUGHOUT'] as const)('says nothing against what it can not tell: %s', async name => {
  const unclear = idea({
    id: 'u',
    event: { kind: 'list_shared' },
    test: test(Verdict[name], { comparison: SHARES }),
  })
  expect(await read([unclear])).toEqual(['Nothing stands out yet'])
  expect(namesIn("Can't say yet")).toEqual(['List shared'])
  expect(await read([unclear, EXPORTED])).toEqual([
    'Nothing stands out yet',
    "Pug tested 1 thing that people do here. It isn't worth trying so far.",
  ])
})

it('says so when none of them has been tested', async () => {
  expect(await read([UNTESTED])).toEqual(['None of these has been tested yet', 'Pug does it tonight.'])
  expect(await read([UNTESTED], false)).toEqual(['None of these has been tested yet'])
})

it('says once when pug is new, from when on people count', async () => {
  const init = { countingStartTime: at('2026-09-12') }
  expect(await read([waiting(init, 'a'), waiting(init, 'b')])).toEqual([
    EARLY,
    'Pug is new here, so at first everybody looks like a new person. Whether people come back can be tested from Sep 27 on, with those who come after Sep 12. What they do on the same day can be tested already.',
  ])
})

it('says that nobody can be recognized', async () => {
  expect(await read([waiting({ cookielessCount: 900n }), UNTESTED])).toEqual([
    "Pug can't say what brings people back here",
    "Pug can't tell who comes back here, because visitors haven't accepted cookies. What they do on the same day can still be tested. How consent works",
  ])
  expect(screen.getByRole('link', { name: 'How consent works' }).getAttribute('href')).toMatch(/^https:\/\/docs\./)
})

// The first visitors have accepted cookies since the older one.
it('goes by the latest test', async () => {
  const before = waiting({ cookielessCount: 900n, testTime: at('2026-09-19') }, 'before')
  const since = waiting({ arrivalCount: 84n, reachedCount: 6n, countingStartTime: at('2025-02-01') }, 'since')
  expect((await read([before, since]))[1]).toMatch(/^Of the 84 new people since Jun 22, 6 came back/)
})

it('says how few have come back so far', async () => {
  const few = { arrivalCount: 84n, reachedCount: 6n, firstArrivalTime: at('2026-06-22') }
  const soFar = 'Of the 84 new people since Jun 22, 6 came back in their second week.'
  expect(await read([waiting(few)])).toEqual([EARLY, `${soFar} ${EVERY_NIGHT}`])
  // One about an event of last week saw fewer of the same people.
  expect(await read([waiting(few), waiting({ testTime: at('2026-09-21') }, 'new')], false)).toEqual([
    EARLY,
    soFar,
    expect.stringContaining("Pug hasn't tested ideas at night lately"),
  ])
})

it('says so when nobody at all has been here long enough', async () => {
  expect((await read([waiting({})]))[1]).toBe(`No new person has their second week behind them yet. ${EVERY_NIGHT}`)
})

it('says when it can say more, by the first of them', async () => {
  const init = (day: string) => ({
    arrivalCount: 84n,
    reachedCount: 6n,
    comparison: { didCount: 12n, neededCount: 90n, expectedTime: at(day) },
  })
  const ideas = [waiting(init('2026-12-20'), 'a'), waiting(init('2026-11-03'), 'b'), waiting(init('2026-09-01'), 'c')]
  expect((await read(ideas))[1]).toMatch(/in their second week\. Pug can probably say more around Nov 3\.$/)
  // Nobody would test them by then.
  expect((await read(ideas, false))[1]).toMatch(/in their second week\.$/)
})

// There are plenty of people then, and it takes more who do one of these.
it('says that too few do them where enough people come', async () => {
  const few = { arrivalCount: 1000n, reachedCount: 220n, comparison: { didCount: 12n } }
  expect(await read([waiting(few)])).toEqual([EARLY, `Too few people have done any of these so far. ${EVERY_NIGHT}`])
})

it('says whom it leaves out where many come without cookies', async () => {
  const init = { arrivalCount: 84n, reachedCount: 6n, cookielessCount: 900n, countingStartTime: at('2025-02-01') }
  expect(await read([waiting(init)])).toEqual([
    EARLY,
    `Of the 84 new people since Jun 22, 6 came back in their second week. ${EVERY_NIGHT}`,
    "Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here. How consent works",
  ])
})

it('says the same of a goal, where visits count', async () => {
  have(CALL)
  const toCall = (init: Parameters<typeof test>[1]) => [idea({ ...waiting(init), outcome: TO_CALL })]
  const early = 'Too early to say what leads to “Call us”'
  expect(await read(toCall({ arrivalCount: 84n, reachedCount: 6n, cookielessCount: 84n }))).toEqual([
    early,
    `Of the 84 visits since Jun 22, 6 reached “Call us”. ${EVERY_NIGHT}`,
  ])
  expect(await read(toCall({}))).toEqual([early, `There were no visits so far. ${EVERY_NIGHT}`])
  const enough = { arrivalCount: 1000n, reachedCount: 220n, comparison: { didCount: 12n } }
  expect((await read(toCall(enough)))[1]).toBe(`Too few visitors have done any of these so far. ${EVERY_NIGHT}`)
  for (const each of screen.getAllByText('Call us')) expect(each.closest('[translate="no"]')).toBeTruthy()
})

// A short month ends in a full stop there.
it.each([
  ['ru', '12 сент.', '22 июн.'],
  ['pt', '12 de set.', '22 de jun.'],
] as const)('ends no sentence with a date in %s', async (language, start, firstDay) => {
  speak(language)
  const aboutFresh = (await read([waiting({ countingStartTime: at('2026-09-12') })]))[1]
  const few = { arrivalCount: 84n, reachedCount: 6n, comparison: { didCount: 1n, expectedTime: at('2026-11-03') } }
  const aboutFew = (await read([waiting(few)]))[1]
  expect(aboutFresh).toContain(start)
  expect(aboutFew).toContain(firstDay)
  expect(`${aboutFresh} ${aboutFew}`).not.toContain('..')
})

// A full stop there brings its own space.
it('puts no space between sentences in Chinese, nor before a link', async () => {
  speak('zh')
  const few = { arrivalCount: 84n, reachedCount: 6n, countingStartTime: at('2025-02-01') }
  const nobody = (await read([waiting({ cookielessCount: 900n })]))[1]
  const [, some, others] = await read([waiting({ ...few, cookielessCount: 900n })])
  expect(nobody).toMatch(/。\S+。了解同意机制$/)
  expect(some).toMatch(/以来新来的84人中\S+。Pug /)
  expect(others).toMatch(/。了解同意机制$/)
})

// A server that was updated this morning hasn't had a night yet.
it('says that Pug tested nothing at night only once a night has been missed', async () => {
  const written = (day: string) => idea({ ...EXPORTED, createTime: at(day) })
  expect(await read([written('2026-09-20')], false)).toHaveLength(2)
  expect((await read([written('2026-09-18')], false))[2]).toBe(
    "Pug hasn't tested ideas at night lately, so their numbers stay as they are until somebody opens one and tests it again.",
  )
})

describe('on a page that a browser has translated', () => {
  const few = (reachedCount: bigint, day: string) =>
    waiting({ arrivalCount: 84n, reachedCount, firstArrivalTime: at('2026-06-22'), testTime: at(day) })

  it.each([
    ['how many there are now', few(7n, '2026-09-21'), EARLY, /Of the 84 new people since Jun 22, 7 came back/],
    ['that it was tested', EXPORTED, 'Nothing stands out yet', /^Pug tested 1 thing/],
  ])('says %s after a new test', async (_, next, title, text) => {
    haveIdeas(few(6n, '2026-09-20'))
    const store = await mount()
    translatePage(document.body)
    haveIdeas(next)
    await act(async () => store.set(loadIdeasAtom))
    expect(large().textContent).toBe(title)
    expect(large().nextElementSibling?.textContent).toMatch(text)
  })

  // By the same test, in which the key of what it says wouldn't change.
  it('says that nothing else does once something was tried', async () => {
    haveIdeas(EXPORTED)
    const store = await mount()
    translatePage(document.body)
    haveIdeas(idea({ ...EXPORTED, tries: [attempt({ endTime: at('2026-09-10'), result: TryResult.DID_NOT_HELP })] }))
    await act(async () => store.set(loadIdeasAtom))
    expect(large().textContent).toBe('Nothing else stands out yet')
  })

  it('speaks of the other choice', async () => {
    have(CALL)
    haveIdeas(few(6n, '2026-09-20'), idea({ ...few(5n, '2026-09-20'), id: 'c', outcome: TO_CALL }))
    await mount()
    translatePage(document.body)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Call us' })))
    expect(large().textContent).toBe('Too early to say what leads to “Call us”')
    expect(large().nextElementSibling?.textContent).toMatch(/^Of the 84 visits since Jun 22, 5 reached “Call us”/)
  })
})

it('gives way to what is worth trying', async () => {
  expect((await read([INVITED, waiting({ cookielessCount: 900n })]))[1]).toBe('Friend invited')
})
