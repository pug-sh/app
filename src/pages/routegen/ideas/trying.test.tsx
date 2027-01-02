import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Try, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { pageEvent } from '@/test/goal-events'
import { CALL, have } from '@/test/goals'
import {
  at,
  attempt,
  crowds,
  haveIdeas,
  haveSearches,
  idea,
  ideasAnswer,
  inLarge,
  large,
  lines,
  mount,
  reaching,
  shown,
  test,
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
const NAME = 'Save something to the wishlist'
const { HOLDS_UP, NO_DIFFERENCE, ONLY_KEEN, OTHER_WAY, NOT_THROUGHOUT } = Verdict
const { ALMOST_EVERYBODY, NEEDS_MORE_PEOPLE, STOPPED_HOLDING_UP, CANNOT_TELL } = Verdict

// It held up before somebody began to try it.
const wish = (tries: Try[], outcome?: typeof TO_CALL) =>
  idea({
    id: 'w',
    event: { kind: 'wishlist_added' },
    test: test(HOLDS_UP, { comparison: { didCount: 30n, reachedShare: 0.334, othersReachedShare: 0.212 } }),
    ...(outcome && { outcome }),
    tries,
  })

type Init = Parameters<typeof attempt>[0]
type Count = [did: number, came: number]
const count = ([did, came]: Count) => ({ didCount: BigInt(did), arrivalCount: BigInt(came) })
const see = async (init: Init, outcome?: typeof TO_CALL) => {
  if (outcome) have(CALL)
  haveIdeas(wish([attempt(init)], outcome))
  shown('w')
  await mount()
  return lines()
}
const [MORE, BACK, REACHED] = ['Do more people do it? ', 'Do they come back? ', 'Do they reach “Call us”? ']
const answerTo = (question: string) =>
  lines()
    .find(line => line?.startsWith(question))
    ?.slice(question.length)
// What stands before a question: a check mark once the answer is yes, an hourglass while it is open.
const markOf = (question: string) => {
  const item = screen.getAllByRole('listitem').find(({ textContent }) => textContent?.startsWith(question.trim()))
  return item
    ?.querySelector('svg')
    ?.getAttribute('class')
    ?.match(/lucide-(\S+)/)?.[1]
}

const SHARES = { didCount: 140n, reachedShare: 0.321, othersReachedShare: 0.212 }
const WORKS = { result: TryResult.WORKS, verdict: HOLDS_UP, moreDoIt: true, comparison: SHARES }
const ENDED = { endTime: at('2026-09-15') }

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})
afterEach(() => void vi.useRealTimers())

it('asks two questions of what somebody tries, and shows who does it now', async () => {
  const comparison = { expectedTime: at('2026-10-14') }
  expect(await see({ moreDoIt: true, comparison })).toEqual([
    "You've been trying to get more people to do this since Sep 1",
    NAME,
    'Do more people do it? Yes: 7 of 100 new visitors, and 3 before.',
    'Do they come back? Pug can probably say around Oct 14.',
    '7 of 100 new visitors do it now',
    '3 of 100 did it before',
  ])
  expect(crowds()).toEqual([7, 3])
  expect([markOf(MORE), markOf(BACK)]).toEqual(['check', 'hourglass'])
})

it('asks the same of visitors where they are to reach a goal', async () => {
  const comparison = { expectedTime: at('2026-10-14') }
  expect((await see({ moreDoIt: true, comparison }, TO_CALL)).slice(2)).toEqual([
    'Do more people do it? Yes: 7 of 100 visitors, and 3 before.',
    'Do they reach “Call us”? Pug can probably say around Oct 14.',
    '7 of 100 visitors do it now',
    '3 of 100 did it before',
  ])
  expect(screen.getAllByText('Call us').every(each => each.closest('[translate="no"]'))).toBe(true)
})

it('opens with what is being tried, whatever else is worth it', async () => {
  const better = idea({
    id: 'a',
    event: { kind: 'friend_invited' },
    test: test(HOLDS_UP, { comparison: { ...SHARES, reachedShare: 0.9 } }),
  })
  haveIdeas(better, wish([attempt()]))
  await mount()
  expect(large().textContent).toBe(NAME)
})

// That would be about what pug finds by itself, and here somebody waits for what comes of the try.
it('says nothing beside it of when Pug can say more', async () => {
  haveSearches()
  await see({}, TO_CALL)
  expect(screen.queryByRole('region', { name: 'When Pug can say more' })).toBeNull()
})

describe('since when', () => {
  const leadOn = async (day: string) => (await see({ startTime: at(day) }))[0]

  it('is from today on, on the first day', async () => {
    expect(await leadOn('2026-09-21')).toBe("From today on, you're trying to get more people to do this")
  })

  it('is the day on which it began, from the next one on', async () => {
    expect(await leadOn('2026-09-20')).toBe("You've been trying to get more people to do this since Sep 20")
  })
})

describe('whether more people do it', () => {
  const MANY: Count = [60, 2000]
  const FEW: Count = [2, 50]
  const LEFT = { result: TryResult.DID_NOT_HELP, verdict: NO_DIFFERENCE, comparison: SHARES }
  const YEAR = { result: TryResult.CANNOT_TELL }

  it.each<[string, Count, Count, Init, string, number[]]>([
    // Before a hundred have come, so many of a hundred would be made up.
    ['nobody came yet', [0, 0], MANY, {}, 'Too early to say. Before, 3 of 100 new visitors did it.', []],
    ['few came', [9, 99], MANY, {}, 'Too early to say. Before, 3 of 100 new visitors did it.', []],
    ['few came, and before', [9, 99], FEW, {}, 'Too early to say.', []],
    ['as many', [60, 2000], MANY, {}, 'Not yet: 3 of 100 new visitors, as before.', [3, 3]],
    ['one more', [80, 2000], MANY, {}, 'Not yet: 4 of 100 new visitors, and 3 before.', [4, 3]],
    ['fewer', [40, 2000], MANY, {}, 'Not yet: 2 of 100 new visitors, and 3 before.', [2, 3]],
    ['few before', [80, 2000], FEW, {}, 'Not yet: 4 of 100 new visitors.', [4]],
    // Pug isn't sure yet. "Not yet" before these two numbers would read as a mistake.
    [
      'clearly higher numbers',
      [140, 2000],
      MANY,
      {},
      'It looks like it so far: 7 of 100 new visitors, and 3 before.',
      [7, 3],
    ],
    ['more', [140, 2000], MANY, { moreDoIt: true }, 'Yes: 7 of 100 new visitors, and 3 before.', [7, 3]],
    ['more, few before', [140, 2000], FEW, { moreDoIt: true }, 'Yes: 7 of 100 new visitors, more than before.', [7]],
    ['more, few came', [9, 99], MANY, { moreDoIt: true }, 'Yes, more than before.', []],
    // Pug compares people on the same system and from the same source, so all together can look the same.
    ['more, by other numbers', [60, 2000], MANY, { moreDoIt: true }, 'Yes, more than before.', []],
    ['as many in the end', [60, 2000], MANY, LEFT, 'No: 3 of 100 new visitors, as before.', [32, 21]],
    ['one more in the end', [80, 2000], MANY, LEFT, 'No: 4 of 100 new visitors, and 3 before.', [32, 21]],
    [
      'higher numbers in the end',
      [140, 2000],
      MANY,
      LEFT,
      'Not clearly: 7 of 100 new visitors, and 3 before.',
      [32, 21],
    ],
    ['few before, in the end', [80, 2000], FEW, LEFT, 'Not clearly: 4 of 100 new visitors.', [32, 21]],
    ['few came in a year', [9, 99], MANY, YEAR, 'Too few people to say.', []],
  ])('says so in words that the numbers bear out: %s', async (_, since, before, init, answer, shownCrowds) => {
    await see({ since: count(since), before: count(before), ...init })
    expect(answerTo(MORE)).toBe(answer)
    expect(crowds()).toEqual(shownCrowds)
    const isYes = answer.startsWith('Yes')
    const isOver = !!init?.result
    expect(markOf(MORE)).toBe(isYes ? 'check' : isOver ? 'minus' : 'hourglass')
  })

  it.each([
    ['a hundred', MANY, 1],
    ['fewer', FEW, 0],
  ])('shows who did it before only where enough came: %s', async (_, before, times) => {
    await see({ since: count([140, 2000]), before: count(before), moreDoIt: true })
    expect(screen.queryAllByText('did it before')).toHaveLength(times)
  })

  it.each<[Count, Count, Init, string]>([
    [[0, 0], MANY, {}, 'Too early to say. Before, 3 of 100 visitors did it.'],
    [[60, 2000], MANY, {}, 'Not yet: 3 of 100 visitors, as before.'],
    [[80, 2000], MANY, {}, 'Not yet: 4 of 100 visitors, and 3 before.'],
    [[80, 2000], FEW, {}, 'Not yet: 4 of 100 visitors.'],
    [[140, 2000], FEW, { moreDoIt: true }, 'Yes: 7 of 100 visitors, more than before.'],
  ])('says it of visitors too: %s since, %s before', async (since, before, init, answer) => {
    await see({ since: count(since), before: count(before), ...init }, TO_CALL)
    expect(answerTo(MORE)).toBe(answer)
  })
})

describe('whether it helps', () => {
  const day = { ...SHARES, expectedTime: at('2026-10-14') }
  const passed = { ...SHARES, expectedTime: at('2026-09-19') }
  const today = { ...SHARES, expectedTime: at('2026-09-21') }
  const EVERYBODY = 'Nearly everybody does it so far, so hardly anybody is left to compare them with.'
  const TWO_WAYS = "Pug compared them with similar people in two ways, and the two don't agree so far."
  const SURE = 'If it stays that way, Pug will be sure around Oct 14.'

  it.each<[string, Init, string, string]>([
    ['too few', { verdict: NEEDS_MORE_PEOPLE, comparison: day }, 'Pug can probably say around Oct 14.', 'hourglass'],
    ['today', { verdict: NEEDS_MORE_PEOPLE, comparison: today }, 'Pug can probably say around Sep 21.', 'hourglass'],
    ['no day', { verdict: NEEDS_MORE_PEOPLE }, 'Too early to say.', 'hourglass'],
    ['a day that passed', { verdict: NEEDS_MORE_PEOPLE, comparison: passed }, 'Too early to say.', 'hourglass'],
    [
      'it does',
      { verdict: HOLDS_UP, comparison: SHARES },
      "Yes: 32 of 100, and 21 of 100 similar people who don't do it.",
      'check',
    ],
    [
      'part of the time',
      { verdict: NOT_THROUGHOUT, comparison: SHARES },
      'More often than similar people, but not all of the time.',
      'hourglass',
    ],
    ['no', { verdict: NO_DIFFERENCE, comparison: day }, `It doesn't look like it so far. ${SURE}`, 'hourglass'],
    ['keen', { verdict: ONLY_KEEN, comparison: day }, `It doesn't look like it so far. ${SURE}`, 'hourglass'],
    ['less', { verdict: OTHER_WAY, comparison: day }, `It doesn't look like it so far. ${SURE}`, 'hourglass'],
    // That ends no try, so the server names no day.
    ['no more', { verdict: STOPPED_HOLDING_UP, comparison: SHARES }, "It doesn't look like it so far.", 'hourglass'],
    ['everybody', { verdict: ALMOST_EVERYBODY, comparison: day }, `${EVERYBODY} ${SURE}`, 'hourglass'],
    ['everybody, no day', { verdict: ALMOST_EVERYBODY }, EVERYBODY, 'hourglass'],
    ['two ways', { verdict: CANNOT_TELL, comparison: day }, `${TWO_WAYS} ${SURE}`, 'hourglass'],
    ['two ways, no day', { verdict: CANNOT_TELL }, TWO_WAYS, 'hourglass'],
  ])('says so, and until when it may turn around: %s', async (_, init, answer, mark) => {
    await see(init)
    expect(answerTo(BACK)).toBe(answer)
    expect(markOf(BACK)).toBe(mark)
  })

  it.each<[string, TryResult, Init, string, string]>([
    ['no', TryResult.DID_NOT_HELP, { verdict: NO_DIFFERENCE }, 'No more often than similar people.', 'minus'],
    ['keen', TryResult.DID_NOT_HELP, { verdict: ONLY_KEEN }, 'No more often than similar people.', 'minus'],
    ['less', TryResult.DID_NOT_HELP, { verdict: OTHER_WAY }, 'Less often than similar people.', 'minus'],
    [
      'everybody',
      TryResult.CANNOT_TELL,
      { verdict: ALMOST_EVERYBODY },
      'Nearly everybody does it, so hardly anybody is left to compare them with.',
      'minus',
    ],
    [
      'two ways',
      TryResult.CANNOT_TELL,
      { verdict: CANNOT_TELL },
      "Pug compared them with similar people in two ways, and the two don't agree. More people won't settle it.",
      'minus',
    ],
    // After a year, whatever pug says by then.
    [
      'a year, too few',
      TryResult.CANNOT_TELL,
      { verdict: NEEDS_MORE_PEOPLE },
      "Pug couldn't find out within a year.",
      'minus',
    ],
    ['a year, no', TryResult.CANNOT_TELL, { verdict: NO_DIFFERENCE }, "Pug couldn't find out within a year.", 'minus'],
    [
      'a year, part of the time',
      TryResult.CANNOT_TELL,
      { verdict: NOT_THROUGHOUT },
      'More often than similar people, but not all of the time.',
      'minus',
    ],
    // No more people did it, so nobody was brought to it.
    [
      'a year, yes',
      TryResult.CANNOT_TELL,
      { verdict: HOLDS_UP },
      "Yes: 32 of 100, and 21 of 100 similar people who don't do it.",
      'check',
    ],
  ])('says why in the end: %s', async (_, result, init, answer, mark) => {
    await see({ comparison: SHARES, ...init, result })
    expect(answerTo(BACK)).toBe(answer)
    expect(markOf(BACK)).toBe(mark)
  })

  it.each<[Init, string]>([
    [{ verdict: HOLDS_UP }, "Yes: 32 of 100, and 21 of 100 similar visitors who don't do it."],
    [{ verdict: NOT_THROUGHOUT }, 'More often than similar visitors, but not all of the time.'],
    [{ verdict: NO_DIFFERENCE, result: TryResult.DID_NOT_HELP }, 'No more often than similar visitors.'],
    [{ verdict: OTHER_WAY, result: TryResult.DID_NOT_HELP }, 'Less often than similar visitors.'],
  ])('says it of visitors too: %o', async (init, answer) => {
    await see({ comparison: SHARES, ...init }, TO_CALL)
    expect(answerTo(REACHED)).toBe(answer)
  })

  // Who do it beside others like them, once that is the answer. Before, it is who does it at all.
  it.each<[string, Init, string[]]>([
    ['it does', { verdict: HOLDS_UP }, ['32 of 100 who do it come back', "21 of 100 similar people who don't"]],
    [
      'it did not help',
      { verdict: NO_DIFFERENCE, result: TryResult.DID_NOT_HELP },
      ['32 of 100 who do it come back', "21 of 100 similar people who don't"],
    ],
    ['part of the time', { verdict: NOT_THROUGHOUT }, ['7 of 100 new visitors do it now', '3 of 100 did it before']],
    [
      'nobody can tell',
      { verdict: CANNOT_TELL, result: TryResult.CANNOT_TELL },
      ['7 of 100 new visitors do it now', '3 of 100 did it before'],
    ],
  ])('has the people behind the answer below it: %s', async (_, init, groups) => {
    expect((await see({ comparison: SHARES, ...init })).slice(-2)).toEqual(groups)
  })

  // 21 of 100 twice would contradict that one of them is ahead.
  it.each<[string, Init, number, number, string, string]>([
    ['it does', { verdict: HOLDS_UP }, 0.214, 0.208, '214 of 1,000', '208 of 1,000'],
    ['less', { verdict: OTHER_WAY, result: TryResult.DID_NOT_HELP }, 0.208, 0.214, '208 of 1,000', '214 of 1,000'],
    ['no', { verdict: NO_DIFFERENCE, result: TryResult.DID_NOT_HELP }, 0.214, 0.208, '21 of 100', '21 of 100'],
  ])('draws two alike only where there is no difference: %s', async (_, init, did, others, ...groups) => {
    const comparison = { didCount: 140n, reachedShare: did, othersReachedShare: others }
    const sides = (await see({ comparison, ...init })).slice(-2)
    expect(sides.map(side => side?.replace(/ (who|similar) .*/, ''))).toEqual(groups)
  })
})

describe('what came of it', () => {
  it.each<[string, Init, string]>([
    ['it works', WORKS, 'It looks like this works'],
    ['it did not help', { result: TryResult.DID_NOT_HELP, verdict: NO_DIFFERENCE }, "This didn't help"],
    ['nobody can tell', { result: TryResult.CANNOT_TELL, verdict: CANNOT_TELL }, "Pug can't tell whether this helps"],
  ])('stands above the name: %s', async (_, init, lead) => {
    expect((await see({ comparison: SHARES, ...init }))[0]).toBe(lead)
  })

  it('has a check mark where it works, and no other', async () => {
    await see(WORKS)
    expect(inLarge().getByText('It looks like this works').closest('p')?.querySelector('svg')).toBeTruthy()
    cleanup()
    await see({ result: TryResult.DID_NOT_HELP, verdict: NO_DIFFERENCE, comparison: SHARES })
    expect(inLarge().getByText("This didn't help").closest('p')?.querySelector('svg')).toBeNull()
  })

  it('reads in the past once somebody has ended it, with its days', async () => {
    expect(await see({ ...WORKS, ...ENDED })).toEqual([
      'It looks like this works',
      NAME,
      'You tried to get more people to do this from Sep 1 to Sep 15.',
      'Did more people do it? Yes: 7 of 100 new visitors, and 3 before.',
      "Did they come back? Yes: 32 of 100, and 21 of 100 similar people who don't do it.",
      '32 of 100 who do it come back',
      "21 of 100 similar people who don't",
    ])
  })

  it('has who did it then, where that is behind its answer', async () => {
    const unclear = { result: TryResult.CANNOT_TELL, verdict: CANNOT_TELL, comparison: SHARES, ...ENDED }
    expect((await see(unclear)).slice(-2)).toEqual(['7 of 100 new visitors did it then', '3 of 100 did it before'])
  })

  it('says all of that of visitors too', async () => {
    const unclear = { result: TryResult.CANNOT_TELL, verdict: ALMOST_EVERYBODY, comparison: SHARES, ...ENDED }
    expect((await see(unclear, TO_CALL)).slice(4)).toEqual([
      'Did they reach “Call us”? Nearly everybody does it, so hardly anybody is left to compare them with.',
      '7 of 100 visitors did it then',
      '3 of 100 did it before',
    ])
  })
})

describe('where Pug does not look at night', () => {
  const STALE = "Pug hasn't looked at this at night lately, so these numbers stay as they are."
  const seeWithout = async (init: Init, nightlyTestTime = at('2026-09-10')) => {
    ideasRPC.list.mockImplementation(async () => ideasAnswer([wish([attempt(init)])], { nightlyTestTime }))
    await mount()
    return lines()
  }

  it('names no day, and says that the numbers stay as they are', async () => {
    const said = await seeWithout({ comparison: { expectedTime: at('2026-10-14') } })
    expect(said).toContain('Do they come back? Too early to say.')
    expect(said).toContain(STALE)
  })

  // It has had no night yet.
  it('leaves that out on its first days', async () => {
    expect(await seeWithout({ startTime: at('2026-09-20') })).not.toContain(STALE)
  })

  it('leaves that out once there is a result, which stays anyway', async () => {
    expect(await seeWithout(WORKS)).not.toContain(STALE)
  })
})

describe('how Pug knows', () => {
  const known = async (...tries: Try[]) => {
    haveIdeas(wish(tries))
    shown('w', 'open')
    await mount()
    return lines()
  }
  const found = (said: (string | undefined)[], start: string) => said.filter(line => line?.startsWith(start))

  it('has the numbers as they were counted', async () => {
    expect(await known(attempt({ since: count([141, 2012]) }))).toContain(
      'Counted from Sep 1 on: 141 of 2,012 new visitors did this. Before, it was 60 of 2,000.',
    )
    cleanup()
    expect(await known(attempt({ since: count([1, 1]), before: count([0, 0]) }))).toContain(
      'Counted from Sep 1 on: 1 of 1 new visitor did this.',
    )
  })

  it('has them by the visit where they are to reach a goal', async () => {
    have(CALL)
    haveIdeas(wish([attempt()], TO_CALL))
    shown('w', 'open')
    await mount()
    expect(lines()).toContain(
      'Counted from Sep 1 on: this was done in 140 of 2,000 visits. Before, it was 60 of 2,000.',
    )
  })

  it('has no numbers before anybody came', async () => {
    expect(found(await known(attempt({ since: count([0, 0]) })), 'Counted')).toEqual([])
  })

  // Those of the idea are about everybody, and may say something else.
  const ALSO_BEFORE = 'Over all the months so far, also before you tried it:'
  const LIKE_THEM =
    'Others like them came in the same month, on the same system and, on a website, from the same source. They were just as new here, and just as active until then.'
  const inShares = (said: (string | undefined)[]) =>
    said.filter(line => line === ALSO_BEFORE || /^(Of those who|Of the visits|At first)/.test(line ?? ''))

  it('has who came back of those who did it since, and says that the rest is about everybody', async () => {
    const comparison = { reachedShare: 0.204, othersReachedShare: 0.198 }
    const said = await known(attempt({ result: TryResult.DID_NOT_HELP, verdict: NO_DIFFERENCE, comparison }))
    expect(said.slice(said.findIndex(line => line?.startsWith('Counted'))).slice(1, 5)).toEqual([
      'Of those who did this, 20% came back. Of others like them, 20% did.',
      LIKE_THEM,
      ALSO_BEFORE,
      'Of those who did this, 33% came back. Of others like them, 21% did.',
    ])
  })

  it('has the same of visits where they are to reach a goal', async () => {
    have(CALL)
    haveIdeas(wish([attempt(WORKS)], TO_CALL))
    shown('w', 'open')
    await mount()
    expect(inShares(lines())).toEqual([
      'Of the visits in which people did this, 32% reached Call us afterwards. Of others like them, 21% did.',
      ALSO_BEFORE,
      'Of the visits in which people did this, 33% reached Call us afterwards. Of others like them, 21% did.',
    ])
  })

  it('says why it looks good at first sight where only keen people do it', async () => {
    const comparison = { didReachedShare: 0.413, restReachedShare: 0.19, reachedShare: 0.384, othersReachedShare: 0.38 }
    expect(inShares(await known(attempt({ verdict: ONLY_KEEN, comparison })))[0]).toBe(
      'At first it looks good: 41% came back, against 19% of everybody else. But whoever does this does more of everything. Compared with others like them, it was 38% against 38%.',
    )
  })

  // A rare one gives its digits to all of them.
  it('writes every share with as many digits', async () => {
    const comparison = { reachedShare: 0.0123, othersReachedShare: 0.0342 }
    expect(inShares(await known(attempt({ verdict: OTHER_WAY, comparison })))).toEqual([
      'Of those who did this, 1.2% came back. Of others like them, 3.4% did.',
      ALSO_BEFORE,
      'Of those who did this, 33.4% came back. Of others like them, 21.2% did.',
    ])
  })

  it.each([NEEDS_MORE_PEOPLE, CANNOT_TELL])('has no share that would look like an answer: %s', async verdict => {
    expect(inShares(await known(attempt({ verdict, comparison: SHARES })))).toEqual([
      ALSO_BEFORE,
      'Of those who did this, 33% came back. Of others like them, 21% did.',
    ])
  })

  // Others like them are a comparison and not an experiment, whatever the idea's own test has to say.
  describe('and what it can not tell', () => {
    const CAUSE = "This can't tell whether it's what brought them back. They may have had another reason for both."
    const AWAY = "This can't tell whether it's what kept them away. They may have had another reason for both."
    const TWO_WAYS =
      'Those who did this came back no more often than others like them, but clearly more often than others who were just as active over the whole first day. What people do last in a visit can look like this whether it brings them back or not.'
    const ACTIVE =
      'Hardly anybody opened other pages and not this one, so Pug could only go by how active they were. Part of the difference may just show who is keen.'
    const AS_MANY = LIKE_THEM.replace('just as active until then', 'had opened as many other pages by then')
    const ALL = { didCount: 30n, reachedShare: 0.334, othersReachedShare: 0.212 }

    // All but the numbers, from where the try's own stand.
    const told = async (
      [verdict, init]: [Verdict, Init?],
      [tested, all]: [Verdict, Init?],
      more: Partial<Parameters<typeof idea>[0]> = {},
    ) => {
      haveIdeas(
        idea({
          ...wish([attempt({ verdict, comparison: { ...SHARES, ...init?.comparison } })]),
          test: test(tested, { comparison: { ...ALL, ...all?.comparison } }),
          ...more,
        }),
      )
      shown('w', 'open')
      await mount()
      const said = lines()
      return said
        .slice(said.findIndex(line => line?.startsWith('Counted')) + 1)
        .filter(line => !/^(Of |At first)/.test(line ?? ''))
    }

    it.each<[string, Verdict, Verdict, string[]]>([
      ['too few before', HOLDS_UP, NEEDS_MORE_PEOPLE, [LIKE_THEM, CAUSE]],
      ['no difference before', HOLDS_UP, NO_DIFFERENCE, [LIKE_THEM, CAUSE, ALSO_BEFORE]],
      ['the same before', HOLDS_UP, HOLDS_UP, [LIKE_THEM, CAUSE, ALSO_BEFORE]],
      ['part of the time', NOT_THROUGHOUT, HOLDS_UP, [LIKE_THEM, CAUSE, ALSO_BEFORE]],
      ['the other way', OTHER_WAY, HOLDS_UP, [LIKE_THEM, AWAY, ALSO_BEFORE, CAUSE]],
      ['no difference since', NO_DIFFERENCE, HOLDS_UP, [LIKE_THEM, ALSO_BEFORE, CAUSE]],
      ['no difference at all', NO_DIFFERENCE, NO_DIFFERENCE, [LIKE_THEM, ALSO_BEFORE]],
      ['two ways', CANNOT_TELL, HOLDS_UP, [TWO_WAYS, LIKE_THEM, ALSO_BEFORE, CAUSE]],
      ['two ways before', HOLDS_UP, CANNOT_TELL, [LIKE_THEM, CAUSE, ALSO_BEFORE, TWO_WAYS]],
      ['two ways all along', CANNOT_TELL, CANNOT_TELL, [TWO_WAYS, LIKE_THEM]],
      ['too few since', NEEDS_MORE_PEOPLE, HOLDS_UP, [ALSO_BEFORE, LIKE_THEM, CAUSE]],
      ['too few at all', NEEDS_MORE_PEOPLE, NEEDS_MORE_PEOPLE, []],
    ])('goes by the try, and says nothing twice: %s', async (_, verdict, tested, said) => {
      expect(await told([verdict], [tested])).toEqual(said)
    })

    it('is about visits where they are to reach a goal', async () => {
      have(CALL)
      const outcome = TO_CALL
      expect(await told([HOLDS_UP], [NEEDS_MORE_PEOPLE], { outcome })).toEqual([
        LIKE_THEM,
        "This can't tell whether it's what led them there. They may have had another reason for both.",
      ])
    })

    // So few came since that hardly any of them opened other pages and not this one.
    it('says each time who the others are where those are not the same', async () => {
      const event = pageEvent('/pricing')
      const sameKind = { comparison: { othersSameKind: true } }
      expect(await told([HOLDS_UP], [HOLDS_UP, sameKind], { event })).toEqual([
        LIKE_THEM,
        ACTIVE,
        CAUSE,
        ALSO_BEFORE,
        AS_MANY,
      ])
      cleanup()
      expect(await told([HOLDS_UP, sameKind], [HOLDS_UP], { event })).toEqual([
        AS_MANY,
        CAUSE,
        ALSO_BEFORE,
        LIKE_THEM,
        ACTIVE,
      ])
      cleanup()
      expect(await told([HOLDS_UP], [HOLDS_UP], { event })).toEqual([LIKE_THEM, ACTIVE, CAUSE, ALSO_BEFORE])
    })

    // Keen people only make it look better than it is.
    it('has nothing to admit where it does not look good', async () => {
      const event = pageEvent('/pricing')
      expect(await told([OTHER_WAY], [NO_DIFFERENCE], { event })).toEqual([LIKE_THEM, AWAY, ALSO_BEFORE])
    })
  })

  describe('from the last test of the idea', () => {
    const tested = async (init: Parameters<typeof test>[1], verdict = HOLDS_UP) => {
      haveIdeas(idea({ ...wish([attempt(WORKS)]), createTime: at('2026-08-20'), test: test(verdict, init) }))
      shown('w', 'open')
      await mount()
      return lines()
    }
    const ALL = { didCount: 30n, reachedShare: 0.334, othersReachedShare: 0.212 }

    // Those who did it since stand above, by the try.
    it('leaves out how many are missing until its numbers are of newer people', async () => {
      const said = await tested({ comparison: ALL, laterComparison: { didCount: 12n, neededCount: 400n } })
      expect(inShares(said)).toContain(ALSO_BEFORE)
      expect(said.filter(line => /did this since|numbers here/.test(line ?? ''))).toEqual([])
    })

    it('has whose its numbers are where those are not of everybody', async () => {
      const said = await tested({ comparison: ALL, earlierComparison: { ...ALL, reachedShare: 0.4 } })
      expect(inShares(said)).not.toContain(ALSO_BEFORE)
      expect(said).toContain('These are the people who came since Aug 20. Before that, it was 40% against 21%.')
    })

    it('has nothing where that had too few people', async () => {
      const said = await tested({ comparison: { didCount: 12n } }, NEEDS_MORE_PEOPLE)
      expect(inShares(said)).toEqual(['Of those who did this, 32% came back. Of others like them, 21% did.'])
      expect(said).not.toContain('With so few, any difference could be chance.')
    })
  })

  it('has every other try, and what came of it', async () => {
    const before = (id: string, from: string, to: string, result?: TryResult) =>
      attempt({ id, startTime: at(from), endTime: at(to), result })
    const said = await known(
      attempt({ id: 'now' }),
      before('e', '2026-08-20', '2026-08-20'),
      before('d', '2026-08-01', '2026-08-12'),
      before('c', '2026-06-01', '2026-07-30', TryResult.CANNOT_TELL),
      before('b', '2026-04-01', '2026-05-30', TryResult.DID_NOT_HELP),
      before('a', '2026-01-05', '2026-03-01', TryResult.WORKS),
    )
    expect(found(said, 'Tried')).toEqual([
      'Tried on Aug 20, and stopped before Pug could say.',
      'Tried from Aug 1 to Aug 12: stopped before Pug could say.',
      "Tried from Jun 1 to Jul 30: Pug can't tell whether this helps.",
      "Tried from Apr 1 to May 30: this didn't help.",
      'Tried from Jan 5 to Mar 1: it looks like this works.',
    ])
  })

  it('says once what it would say of two', async () => {
    const stopped = (id: string) => attempt({ id, startTime: at('2026-08-20'), endTime: at('2026-08-20') })
    expect(found(await known(attempt({ id: 'now' }), stopped('b'), stopped('a')), 'Tried')).toEqual([
      'Tried on Aug 20, and stopped before Pug could say.',
    ])
  })

  // That one stands above, with its days.
  it('leaves out the one that it shows', async () => {
    expect(found(await known(attempt({ ...WORKS, ...ENDED })), 'Tried')).toEqual([])
  })

  it('has one that was stopped where nothing else says so', async () => {
    expect(found(await known(attempt(ENDED)), 'Tried')).toEqual([
      'Tried from Sep 1 to Sep 15: stopped before Pug could say.',
    ])
  })

  // It would change nothing in the numbers above it.
  it('offers no new test while somebody tries it, and says nothing of old ones', async () => {
    const old = { ...wish([attempt()]), test: test(HOLDS_UP, { testTime: at('2026-09-01'), comparison: SHARES }) }
    const offers = async (tries: Try[]) => {
      cleanup()
      ideasRPC.list.mockImplementation(async () =>
        ideasAnswer([idea({ ...old, tries })], { nightlyTestTime: at('2026-09-01') }),
      )
      shown('w', 'open')
      await mount()
      return [!!screen.queryByRole('button', { name: 'Test again' }), found(lines(), "Pug hasn't tested ideas").length]
    }
    expect(await offers([attempt()])).toEqual([false, 0])
    expect(await offers([attempt({ ...WORKS, ...ENDED })])).toEqual([true, 1])
  })
})

describe('on a page that a browser has translated', () => {
  const reload = async (before: Init, after: Init, more: Partial<Parameters<typeof idea>[0]> = {}) => {
    if (more.outcome) have(CALL)
    haveIdeas(idea({ ...wish([attempt(before)]), ...more }))
    const store = await mount()
    translatePage(document.body)
    haveIdeas(idea({ ...wish([attempt(after)]), ...more }))
    await act(async () => store.set(loadIdeasAtom))
  }

  it('has the answers of this night, and not those of the last one', async () => {
    await reload({ since: count([9, 99]) }, { moreDoIt: true, verdict: HOLDS_UP, comparison: SHARES })
    expect(answerTo(MORE)).toBe('Yes: 7 of 100 new visitors, and 3 before.')
    expect(answerTo(BACK)).toBe("Yes: 32 of 100, and 21 of 100 similar people who don't do it.")
    expect(lines().slice(-2)).toEqual(['32 of 100 who do it come back', "21 of 100 similar people who don't"])
  })

  // The crowds were there before, so nothing of them is drawn anew.
  it('has how many do it by this night', async () => {
    await reload({ since: count([140, 2000]) }, { since: count([160, 2000]) })
    expect(lines().slice(-2)).toEqual(['8 of 100 new visitors do it now', '3 of 100 did it before'])
  })

  it('has how many come back by this night, also behind it', async () => {
    shown('w', 'open')
    await reload(WORKS, { ...WORKS, comparison: { ...SHARES, reachedShare: 0.354 } })
    expect(lines()).toContain('35 of 100 who do it come back')
    expect(lines()).toContain('Of those who did this, 35% came back. Of others like them, 21% did.')
  })

  // A try moves on without another test of the idea, and a rare share of it gives all of them another decimal.
  it('has every share with the decimals of this night', async () => {
    const shares = { reachedShare: 0.334, othersReachedShare: 0.212 }
    const before = { ...shares, didCount: 30n }
    const months = ['2026-08', '2026-09'].map(month => ({ ...shares, month }))
    const more = {
      createTime: at('2026-08-20'),
      test: test(HOLDS_UP, { comparison: { ...before, months }, earlierComparison: { ...before, reachedShare: 0.4 } }),
    }
    shown('w', 'open')
    await reload(WORKS, { ...WORKS, comparison: { ...SHARES, othersReachedShare: 0.021 } }, more)
    expect(lines().filter(line => line?.includes('%'))).toEqual([
      'Of those who did this, 32.1% came back. Of others like them, 2.1% did.',
      'Of those who did this, 33.4% came back. Of others like them, 21.2% did.',
      'These are the people who came since Aug 20. Before that, it was 40.0% against 21.2%.',
      'Of all new people, 22.0% come back in their second week.',
    ])
    const monthly = screen.getAllByRole('cell').map(({ textContent }) => textContent)
    expect(monthly).toEqual(['33.4%', '21.2%', '33.4%', '21.2%'])
  })

  it('has who the others are by this night', async () => {
    const like = (othersSameKind: boolean) => ({ ...WORKS, comparison: { ...SHARES, othersSameKind } })
    shown('w', 'open')
    await reload(like(false), like(true), { event: pageEvent('/pricing') })
    const others = lines().filter(line => line?.startsWith('Others like them came'))
    expect(others.map(line => line?.split('They were ')[1])).toEqual([
      'just as new here, and had opened as many other pages by then.',
      'just as new here, and just as active until then.',
    ])
  })

  // React would take out words of its own that the translator has put others in place of.
  it('has another verdict of this night behind it', async () => {
    const keen = { didReachedShare: 0.413, restReachedShare: 0.19, reachedShare: 0.384, othersReachedShare: 0.38 }
    shown('w', 'open')
    await reload({ verdict: ONLY_KEEN, comparison: keen }, { verdict: NO_DIFFERENCE, comparison: keen })
    expect(lines()).toContain('Of those who did this, 38% came back. Of others like them, 38% did.')
    expect(lines().join(' ')).not.toContain('At first it looks good')
  })

  it('has what came of it once that is known', async () => {
    await reload({}, WORKS)
    expect(lines()[0]).toBe('It looks like this works')
  })

  it('has its days once somebody has ended it', async () => {
    shown('w')
    await reload(WORKS, { ...WORKS, ...ENDED })
    expect(lines()[2]).toBe('You tried to get more people to do this from Sep 1 to Sep 15.')
    expect(lines()[3]).toMatch(/^Did more people do it[?] /)
  })

  it('asks in the past whether they reached a goal, and who did it then', async () => {
    const unclear = { verdict: CANNOT_TELL, result: TryResult.CANNOT_TELL }
    shown('w')
    await reload(unclear, { ...unclear, ...ENDED }, { outcome: TO_CALL })
    expect(lines()[4]).toMatch(/^Did they reach “Call us”[?] /)
    expect(lines()[5]).toBe('7 of 100 visitors did it then')
  })
})

// Each state once: the page is read by people who never heard of statistics.
it.each<[string, Init]>([
  ['begun', {}],
  ['works', WORKS],
  ['no', { verdict: NO_DIFFERENCE, comparison: { ...SHARES, expectedTime: at('2026-10-14') } }],
  ['two ways', { verdict: CANNOT_TELL, result: TryResult.CANNOT_TELL }],
])('has no word of statistics: %s', async (_, init) => {
  expect((await see(init)).join(' ')).not.toMatch(
    /signific|correlat|confiden|control group|cohort|sample|percent|%|caus|prove/i,
  )
})

it('has no space between a question and its answer in Chinese', async () => {
  speak('zh')
  const [lead, , ...said] = await see({ moreDoIt: true })
  for (const line of [lead, ...said]) expect(line).not.toMatch(/[。？] |[a-z]{3}/i)
})

// An abbreviated month ends in a full stop of its own there, and so does a year.
it.each([
  ['ru', '14 окт.'],
  ['pt', '14 de out.'],
] as const)('ends no sentence with a date in %s', async (language, day) => {
  speak(language)
  const comparison = { ...SHARES, expectedTime: at('2026-10-14') }
  for (const verdict of [NEEDS_MORE_PEOPLE, NO_DIFFERENCE, CANNOT_TELL, ALMOST_EVERYBODY]) {
    const said = (await see({ verdict, comparison })).join(' ')
    expect(said).toContain(day)
    expect(said).not.toContain('..')
    cleanup()
  }

  const other = (id: string, from: string, to: string) =>
    attempt({ id, startTime: at(from), endTime: at(to), result: TryResult.UNSPECIFIED })
  haveIdeas(
    wish([
      attempt({ ...WORKS, ...ENDED }),
      other('b', '2026-08-01', '2026-08-12'),
      other('a', '2025-08-20', '2025-08-20'),
    ]),
  )
  shown('w', 'open')
  await mount()
  expect(lines().join(' ')).not.toContain('..')
})
