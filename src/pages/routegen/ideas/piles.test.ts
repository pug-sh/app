import { describe, expect, it } from 'vitest'
import { type Idea, type Try, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent, pageEvent, screenEvent } from '@/test/goal-events'
import { at, attempt, BACK, comparison, idea, reaching, SHARES, search, test } from '@/test/ideas'
import { aimsOf } from './aims'
import { pilesOf, shortListOf } from './piles'

const SIGNUP = { id: 'g1', event: pageEvent('/welcome', '/welcome/') }
const ORDER = { id: 'g2', event: buttonEvent('Order') }
const goals = [SIGNUP, ORDER]

type Init = Parameters<typeof test>[1]
// Of 1,000 people, 100 did it, unless it says otherwise.
const tested = (id: string, verdict: Verdict, init: Init = {}, outcome = BACK) =>
  idea({
    id,
    event: { kind: `did_${id}` },
    outcome,
    test: test(verdict, { comparison: comparison({ didCount: 100n }), ...init }),
  })
const did = (didCount: bigint) => ({ comparison: { didCount } })
const ahead = (reachedShare: number) => ({ comparison: { ...SHARES, didCount: 100n, reachedShare } })

const pilesIn = (ideas: Idea[], at = 0) => {
  const aims = aimsOf(ideas, goals)
  return pilesOf(aims[at], aims)
}
const idsOf = (things: { idea: Idea }[]) => things.map(({ idea: { id } }) => id)
const reasons = (ideas: Idea[], at?: number) =>
  Object.fromEntries(pilesIn(ideas, at).notWorth.map(({ idea: { id }, reason }) => [id, reason]))

describe('the piles', () => {
  it.each([
    ['worth', Verdict.HOLDS_UP],
    ['notWorth', Verdict.NO_DIFFERENCE],
    ['notWorth', Verdict.ONLY_KEEN],
    ['notWorth', Verdict.OTHER_WAY],
    ['notWorth', Verdict.ALMOST_EVERYBODY],
    ['notWorth', Verdict.STOPPED_HOLDING_UP],
    ['open', Verdict.NEEDS_MORE_PEOPLE],
    ['open', Verdict.NOT_THROUGHOUT],
    ['open', Verdict.CANNOT_TELL],
    ['open', Verdict.UNSPECIFIED],
  ] as const)('have under "%s" what was found: %s', (name, verdict) => {
    const { worth, notWorth, open } = pilesIn([tested('a', verdict)])
    expect({ worth: idsOf(worth), notWorth: idsOf(notWorth), open: idsOf(open) }).toEqual({
      worth: [],
      notWorth: [],
      open: [],
      [name]: ['a'],
    })
  })

  it('have what was never tested with what is open', () => {
    expect(idsOf(pilesIn([idea({ id: 'a', event: { kind: 'walked' } })]).open)).toEqual(['a'])
  })

  it('are about one result alone', () => {
    const ideas = [tested('a', Verdict.HOLDS_UP), tested('b', Verdict.HOLDS_UP, {}, reaching(ORDER.event))]
    expect(idsOf(pilesIn(ideas).worth)).toEqual(['a'])
    expect(idsOf(pilesIn(ideas, 2).worth)).toEqual(['b'])
  })
})

describe('what is worth trying', () => {
  it('begins with the biggest difference', () => {
    const ideas = [
      tested('a', Verdict.HOLDS_UP, ahead(0.3)),
      tested('b', Verdict.HOLDS_UP, ahead(0.6)),
      tested('c', Verdict.HOLDS_UP, ahead(0.4)),
    ]
    expect(idsOf(pilesIn(ideas).worth)).toEqual(['b', 'c', 'a'])
  })

  // Who set a goal knows about it already.
  it("has the goals' own events after what is news, and addresses after every name", () => {
    const page = { event: pageEvent('/tour', '/tour/') }
    const ideas = [
      idea({ ...tested('page', Verdict.HOLDS_UP, ahead(0.9)), ...page }),
      idea({ ...tested('goal', Verdict.HOLDS_UP, ahead(0.8)), event: SIGNUP.event }),
      tested('news', Verdict.HOLDS_UP, ahead(0.3)),
      // Somebody gave it a name.
      idea({ ...tested('named', Verdict.HOLDS_UP, ahead(0.4)), ...page, displayName: 'Saw the tour' }),
    ]
    expect(idsOf(pilesIn(ideas).worth)).toEqual(['named', 'news', 'goal', 'page'])
  })

  // The cart before an order is no news.
  it('ends with what nearly everybody does on the way there', () => {
    const about = (id: string, init: Init) => tested(id, Verdict.HOLDS_UP, init, reaching(ORDER.event))
    const ideas = [about('cart', { ...ahead(0.9), usualStep: true }), about('search', ahead(0.3))]
    expect(idsOf(pilesIn(ideas, 2).worth)).toEqual(['search', 'cart'])
  })
})

describe('why something is not worth pushing', () => {
  it('is that it changes nothing, or that they come back less often', () => {
    expect(
      reasons([
        tested('a', Verdict.NO_DIFFERENCE),
        tested('b', Verdict.ONLY_KEEN),
        tested('c', Verdict.STOPPED_HOLDING_UP),
        tested('d', Verdict.OTHER_WAY),
      ]),
    ).toEqual({ a: 'same', b: 'same', c: 'same', d: 'less' })
  })

  it('is that most people do it anyway', () => {
    expect(
      reasons([
        tested('a', Verdict.NO_DIFFERENCE, did(510n)),
        tested('b', Verdict.NO_DIFFERENCE, did(490n)),
        tested('c', Verdict.ALMOST_EVERYBODY),
      ]),
    ).toEqual({ a: 'usual', b: 'same', c: 'usual' })
  })

  // Somebody who reads there that orders aren't worth it stops trusting Pug.
  it('is that a goal needs it: as the goal itself, on the way to one, or as worth trying for one', () => {
    const order = reaching(ORDER.event)
    const ofReached = (didReachedShare: number) => ({
      reachedCount: 100n,
      comparison: { didCount: 200n, reachedShare: 0.3, didReachedShare },
    })
    const ideas = [
      idea({ ...tested('goal', Verdict.OTHER_WAY), event: SIGNUP.event }),
      tested('cart', Verdict.OTHER_WAY),
      idea({ ...tested('cart', Verdict.NO_DIFFERENCE, { usualStep: true }, order), id: 'x' }),
      tested('list', Verdict.NO_DIFFERENCE, did(900n)),
      // 52 of the 100 who ordered had done it.
      idea({ ...tested('list', Verdict.NO_DIFFERENCE, ofReached(0.26), order), id: 'y' }),
      tested('search', Verdict.NO_DIFFERENCE),
      idea({ ...tested('search', Verdict.HOLDS_UP, {}, order), id: 'z' }),
      tested('help', Verdict.NO_DIFFERENCE),
      // 48 of them.
      idea({ ...tested('help', Verdict.NO_DIFFERENCE, ofReached(0.24), order), id: 'w' }),
    ]
    expect(reasons(ideas)).toEqual({ goal: 'needed', cart: 'needed', list: 'needed', search: 'needed', help: 'same' })
  })

  // It makes no difference, and yet nobody orders without the cart.
  it('is that it is a step on the way to the same goal', () => {
    const about = (id: string, verdict: Verdict, init: Init) => tested(id, verdict, init, reaching(ORDER.event))
    const ideas = [
      about('cart', Verdict.NO_DIFFERENCE, { usualStep: true }),
      about('list', Verdict.NO_DIFFERENCE, { usualStep: true, ...did(900n) }),
      about('help', Verdict.OTHER_WAY, { usualStep: true }),
      // 60 of the 100 who ordered had done it, which isn't most of them by far.
      about('tour', Verdict.NO_DIFFERENCE, {
        reachedCount: 100n,
        comparison: { didCount: 200n, reachedShare: 0.3, didReachedShare: 0.3 },
      }),
    ]
    expect(reasons(ideas, 2)).toEqual({ cart: 'step', list: 'usual', help: 'less', tour: 'same' })
  })

  // Or somebody would read "keep this" one day and nothing of it the next.
  it('stays the same on a night that settles nothing', () => {
    const unsettled = { comparisonTime: at('2026-09-19') }
    const ideas = [
      tested('list', Verdict.NO_DIFFERENCE, { ...did(900n), ...unsettled }),
      tested('search', Verdict.NO_DIFFERENCE),
      idea({
        ...tested(
          'search',
          Verdict.NO_DIFFERENCE,
          { reachedCount: 100n, comparison: { didCount: 200n, reachedShare: 0.3, didReachedShare: 0.3 }, ...unsettled },
          reaching(ORDER.event),
        ),
        id: 'z',
      }),
    ]
    expect(reasons(ideas)).toEqual({ list: 'usual', search: 'needed' })
  })

  it('is for a goal that it brings people back', () => {
    const ideas = [
      tested('a', Verdict.HOLDS_UP),
      idea({ ...tested('a', Verdict.NO_DIFFERENCE, {}, reaching(ORDER.event)), id: 'b' }),
    ]
    expect(reasons(ideas, 2)).toEqual({ b: 'needed' })
  })

  // The server knows it of every step on the way, also of those that it never tried.
  describe('is that a goal needs it, as a server says that looks by itself', () => {
    const signup = reaching(SIGNUP.event)
    const order = reaching(ORDER.event)
    const flat = (id: string, init: Partial<Idea> = {}, outcome = BACK) =>
      idea({ ...tested(id, Verdict.NO_DIFFERENCE, {}, outcome), ...init })
    const STEP = flat('step', { stepToGoalIds: ['g2'] })
    type Rest = { ideas?: Idea[]; has?: typeof goals | null }
    // It has looked into all three, and found these for the one.
    const reasonsOf = (outcome: typeof BACK, finds: Idea[], { ideas = [], has = goals }: Rest = {}) => {
      const searched = (to: typeof BACK, outcomeGoalId = '') =>
        search({ outcome: to, outcomeGoalId, finds: to === outcome ? finds : [] })
      const aims = aimsOf(ideas, has, true, [searched(BACK), searched(signup, 'g1'), searched(order, 'g2')])
      const { notWorth } = pilesOf(aims[[BACK, signup, order].indexOf(outcome)], aims)
      return Object.fromEntries(notWorth.map(({ idea: { id }, reason }) => [id, reason]))
    }

    it('of a step on the way, and of what is worth trying for it', () => {
      const leads = flat('leads', { holdsUpForGoalIds: ['g1'] })
      expect(reasonsOf(BACK, [flat('plain'), STEP, leads])).toEqual({ plain: 'same', step: 'needed', leads: 'needed' })
    })

    it('but not of a step to what this is about', () => {
      const own = flat('own', { stepToGoalIds: ['g2'], outcomeGoalId: 'g2' }, order)
      const both = flat('both', { stepToGoalIds: ['g2', 'g1'], outcomeGoalId: 'g2' }, order)
      const returns = flat('returns', { holdsUpForSecondWeekReturn: true }, order)
      expect(reasonsOf(order, [own, both, returns])).toEqual({ own: 'same', both: 'needed', returns: 'needed' })
    })

    // It keeps its id, and pug hasn't looked into the event that took the place of the other.
    it('but not of a goal that is another event since', () => {
      const has = [SIGNUP, { id: 'g2', event: buttonEvent('Book') }]
      expect(reasonsOf(BACK, [STEP], { has })).toEqual({ step: 'same' })
      expect(reasonsOf(BACK, [STEP], { has: [SIGNUP] })).toEqual({ step: 'same' })
    })

    it('also where the goals could not be read', () => {
      expect(reasonsOf(BACK, [STEP], { has: null })).toEqual({ step: 'needed' })
    })

    // Somebody wrote it down, and pug tests that at once.
    it('or as an idea says since', () => {
      const ideas = [tested('since', Verdict.HOLDS_UP, {}, order)]
      expect(reasonsOf(BACK, [flat('since')], { ideas })).toEqual({ since: 'needed' })
    })
  })

  it('goes by everybody who did it, and not by those alone that were compared', () => {
    const ideas = [
      tested('a', Verdict.NO_DIFFERENCE, { ...did(100n), didCount: 510n }),
      tested('b', Verdict.NO_DIFFERENCE, { ...did(900n), didCount: 490n }),
    ]
    expect(reasons(ideas)).toEqual({ a: 'usual', b: 'same' })
  })

  // No goal needs what leads to an event that is none.
  it('has nothing to do with an event that is no goal', () => {
    const ideas = [
      tested('a', Verdict.NO_DIFFERENCE),
      idea({ ...tested('a', Verdict.HOLDS_UP, { usualStep: true }, reaching({ kind: 'rated' })), id: 'b' }),
    ]
    expect(reasons(ideas)).toEqual({ a: 'same' })
  })
})

it('has names first, then buttons and screens, then addresses, each with what most people do on top', () => {
  const ideas = [
    idea({ ...tested('page', Verdict.NO_DIFFERENCE, did(400n)), event: pageEvent('/faq', '/faq/') }),
    idea({ ...tested('button', Verdict.NO_DIFFERENCE, did(300n)), event: buttonEvent('Apply') }),
    idea({ ...tested('screen', Verdict.NO_DIFFERENCE, did(350n)), event: screenEvent('Home') }),
    tested('few', Verdict.NO_DIFFERENCE, did(20n)),
    tested('many', Verdict.NO_DIFFERENCE, did(200n)),
    idea({ id: 'never', event: { kind: 'walked' } }),
    tested('waiting', Verdict.NEEDS_MORE_PEOPLE, did(40n)),
  ]
  const { notWorth, open } = pilesIn(ideas)
  expect(idsOf(notWorth)).toEqual(['many', 'few', 'screen', 'button', 'page'])
  expect(idsOf(open)).toEqual(['waiting', 'never'])
})

describe('what somebody tries', () => {
  const tries = (id: string, verdict: Verdict, ...tries: Try[]) => idea({ ...tested(id, verdict), tries })
  const ended = (day: string, result = TryResult.UNSPECIFIED) => attempt({ id: day, endTime: at(day), result })
  const { HOLDS_UP, NO_DIFFERENCE, NEEDS_MORE_PEOPLE } = Verdict
  const sorted = (ideas: Idea[], at?: number) => {
    const { trying, worth, notWorth, open, tried } = pilesIn(ideas, at)
    return [trying?.idea.id, ...[worth, notWorth, open, tried].map(idsOf)]
  }

  it.each([HOLDS_UP, NO_DIFFERENCE, NEEDS_MORE_PEOPLE])('is in no pile, whatever a test says of it: %s', verdict => {
    expect(sorted([tested('a', HOLDS_UP), tries('b', verdict, attempt())])).toEqual(['b', ['a'], [], [], []])
  })

  it('is about one result alone', () => {
    const other = idea({ ...tries('b', HOLDS_UP, attempt()), outcome: reaching(ORDER.event) })
    expect(sorted([tested('a', HOLDS_UP), other])).toEqual([undefined, ['a'], [], [], []])
    expect(sorted([tested('a', HOLDS_UP), other], 2)).toEqual(['b', [], [], [], []])
  })

  it('is that alone once it is tried again', () => {
    const again = tries('a', HOLDS_UP, attempt({ id: 'again' }), ended('2026-09-05', TryResult.WORKS))
    expect(sorted([again])).toEqual(['a', [], [], [], []])
  })

  // Or its answer would be gone before anybody has read it.
  it('stays that once it has a result, until somebody ends it', () => {
    const answered = attempt({ result: TryResult.WORKS })
    expect(sorted([tries('a', HOLDS_UP, answered)])).toEqual(['a', [], [], [], []])
  })

  it('goes to what was tried before with its result, the last one first', () => {
    const ideas = [
      tries('a', HOLDS_UP, ended('2026-09-05', TryResult.WORKS)),
      tries('b', NO_DIFFERENCE, ended('2026-09-15', TryResult.DID_NOT_HELP)),
      tries('c', NEEDS_MORE_PEOPLE, ended('2026-09-10', TryResult.CANNOT_TELL)),
      tested('d', HOLDS_UP),
    ]
    expect(sorted(ideas)).toEqual([undefined, ['d'], [], [], ['b', 'c', 'a']])
    // It says what came of it, and not why it isn't worth pushing.
    expect(pilesIn(ideas).tried.map(({ reason }) => reason)).toEqual([undefined, undefined, undefined])
  })

  // One wrong press would take the best of them away for good.
  it('goes back to where it was when it is stopped before that', () => {
    const ideas = [tries('a', HOLDS_UP, ended('2026-09-05')), tries('b', NO_DIFFERENCE, ended('2026-09-05'))]
    expect(sorted(ideas)).toEqual([undefined, ['a'], ['b'], [], []])
  })

  it('goes by its last result after one more try that was stopped', () => {
    const again = tries('a', HOLDS_UP, ended('2026-09-15'), ended('2026-09-05', TryResult.WORKS))
    expect(sorted([again])).toEqual([undefined, [], [], [], ['a']])
  })
})

describe('the names on the page', () => {
  const plain = (id: string, n: bigint) => tested(id, Verdict.NO_DIFFERENCE, did(n))
  const page = (path: string, n: bigint) => idea({ ...plain(path, n), event: pageEvent(path, `${path}/`) })
  const short = (ideas: Idea[], largeId?: string) => {
    const { notWorth } = pilesIn(ideas)
    const large = notWorth.find(({ idea: { id } }) => id === largeId)
    const list = shortListOf(notWorth, { most: 3, large })
    return list && [idsOf(list.names), list.more]
  }

  it('are a few, without addresses and without what has another reason', () => {
    const ideas = [
      plain('a', 90n),
      page('/a', 80n),
      plain('b', 70n),
      tested('c', Verdict.OTHER_WAY),
      plain('d', 60n),
      plain('e', 50n),
    ]
    expect(short(ideas)).toEqual([['a', 'b', 'd'], 3])
    expect(short(ideas.slice(0, 2))).toEqual([['a'], 1])
  })

  it('are addresses where there is nothing else', () => {
    expect(short([page('/a', 9n), page('/b', 8n), page('/c', 7n), page('/d', 6n)])).toEqual([['/a', '/b', '/c'], 1])
  })

  // A name can't do without that one.
  it('are no list where each has another reason', () => {
    expect(short([tested('c', Verdict.OTHER_WAY)])).toBeUndefined()
  })

  // Of 60 things that pug tried for an order, half can lead away from it.
  it('are none, and only a number, where many have another reason each', () => {
    const away = ['a', 'b', 'c', 'd'].map(id => tested(id, Verdict.OTHER_WAY))
    expect(short(away)).toEqual([[], 4])
    expect(short(away.slice(1))).toBeUndefined()
  })

  // What was tried last would be the one that is missing.
  it('have addresses among what was tried before', () => {
    const tries = [attempt({ endTime: at('2026-09-05'), result: TryResult.WORKS })]
    const ideas = [idea({ ...page('/a', 90n), tries }), idea({ ...plain('b', 80n), tries })]
    const { tried } = pilesIn(ideas)
    expect(idsOf(shortListOf(tried, { most: 5 })?.names ?? [])).toEqual(['/a', 'b'])
  })

  // Or it would be gone from its list by the press that showed it.
  it('have the one that is shown large, in its place', () => {
    const other = tested('e', Verdict.OTHER_WAY, did(50n))
    const ideas = [plain('a', 90n), plain('b', 80n), plain('c', 70n), plain('d', 60n), other]
    expect(short(ideas, 'b')).toEqual([['a', 'b', 'c'], 2])
    expect(short(ideas, 'd')).toEqual([['a', 'b', 'c', 'd'], 1])
    // The reason below the names isn't this one's, which stands large with its own.
    expect(short(ideas, 'e')).toEqual([['a', 'b', 'c'], 2])
  })
})
