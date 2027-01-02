import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, OutcomeSchema, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent, pageEvent } from '@/test/goal-events'
import { at, attempt, BACK, idea, reaching, SHARES, search, test, UNTESTED } from '@/test/ideas'
import { type Aim, aimsOf, choicesOf, digestOf, isFound, startAim, triedFor } from './aims'

const PRICING = pageEvent('/pricing', '/pricing/')
const CALL = buttonEvent('Book a call')
const goals = [
  { id: 'g1', event: PRICING },
  { id: 'g2', event: CALL },
]
const about = (id: string, outcome = BACK) => idea({ id, event: { kind: `did_${id}` }, outcome })
const listed = (aims: Aim<{ id: string }>[]) =>
  aims.map(({ goal, event, ideas }) => [goal?.id ?? event?.kind ?? 'back', ideas.map(({ id }) => id)])

it('has coming back first, then every goal in their order, then any other event that an idea is about', () => {
  const ideas = [
    about('a', reaching({ kind: 'paid' })),
    about('b', reaching(CALL)),
    about('d', reaching({ kind: 'rated' })),
    about('e'),
    about('f', reaching(CALL)),
  ]
  expect(listed(aimsOf(ideas, goals))).toEqual([
    ['back', ['e']],
    ['g1', []],
    ['g2', ['b', 'f']],
    ['paid', ['a']],
    ['rated', ['d']],
  ])
})

// Nobody could reach those ideas any more.
it('leaves out coming back where nobody can be recognized, unless an idea is about it', () => {
  expect(listed(aimsOf([about('b', reaching(CALL))], goals, false))).toEqual([
    ['g1', []],
    ['g2', ['b']],
  ])
  expect(listed(aimsOf([about('e')], goals, false))[0]).toEqual(['back', ['e']])
  expect(aimsOf([], [], false)).toEqual([])
})

it('finds the goal however its filters were ordered', () => {
  const plan = { property: 'plan', operator: FilterOperator.EQUALS, value: 'pro' }
  const country = { property: '$country', operator: FilterOperator.EQUALS, value: 'NP' }
  const signup = (...filters: MessageInitShape<typeof PropertyFilterSchema>[]) =>
    create(EventFilterSchema, { kind: 'signup', filters })
  const ideas = [about('a', reaching(signup(plan, country)))]
  expect(listed(aimsOf(ideas, [{ id: 'g4', event: signup(country, plan) }], false))).toEqual([['g4', ['a']]])
})

it('keeps ideas about one event together after its goal is gone', () => {
  const ideas = [about('a', reaching(CALL)), about('b'), about('c', reaching(CALL))]
  expect(listed(aimsOf(ideas, []))).toEqual([
    ['back', ['b']],
    ['click', ['a', 'c']],
  ])
})

// A newer server can know outcomes that this build has no words for.
it('leaves out an idea about something it cannot name', () => {
  expect(listed(aimsOf([idea({ ...UNTESTED, outcome: create(OutcomeSchema) })], []))).toEqual([['back', []]])
})

const worth = (id: string, outcome = BACK) =>
  idea({ ...about(id, outcome), test: test(Verdict.HOLDS_UP, { comparison: SHARES }) })
const waiting = (id: string, outcome = BACK) =>
  idea({ ...about(id, outcome), test: test(Verdict.NEEDS_MORE_PEOPLE, { comparison: { didCount: 120n } }) })
const searched = (outcome: typeof BACK, ...ids: string[]) =>
  search({ outcome, finds: ids.map(id => waiting(id, outcome)) })
const startsWith = (aims: Aim<{ id: string }>[], last?: string, isApp = false) => {
  const aim = startAim(aims, { last: last === undefined ? last : digestOf(last), isApp })
  return aim && listed([aim])[0][0]
}

it('opens with what it was left with, as long as that is there', () => {
  const aims = aimsOf([worth('a')], goals)
  expect(startsWith(aims, aims[2].key)).toBe('g2')
  expect(startsWith(aims, 'gone')).toBe('back')
})

it('opens with what has something worth trying, or else with what has ideas at all', () => {
  expect(startsWith(aimsOf([about('a'), worth('b', reaching(CALL))], goals))).toBe('g2')
  expect(startsWith(aimsOf([about('b', reaching(CALL))], goals))).toBe('g2')
})

// Somebody waits for what that says.
it('opens with what is being tried, unless it was left with something else', () => {
  const trying = idea({ ...waiting('b', reaching(CALL)), tries: [attempt()] })
  const aims = aimsOf([worth('a'), trying], goals)
  expect(startsWith(aims)).toBe('g2')
  expect(startsWith(aims, 'return')).toBe('back')
})

it('opens with what there is still to try, and not with what was', () => {
  const tried = attempt({ endTime: at('2026-09-10'), result: TryResult.WORKS })
  const before = idea({ ...worth('a'), tries: [tried] })
  expect(startsWith(aimsOf([before, worth('b', reaching(CALL))], goals))).toBe('g2')
  expect(startsWith(aimsOf([before], goals))).toBe('back')
})

// An app lives by who comes back, and a website by its goals.
it('opens without ideas with coming back in an app, and with the first goal on a website', () => {
  expect(startsWith(aimsOf([], goals), undefined, true)).toBe('back')
  expect(startsWith(aimsOf([], goals))).toBe('g1')
  expect(startsWith(aimsOf([], []))).toBe('back')
  expect(startsWith(aimsOf([], goals, false), undefined, true)).toBe('g1')
  expect(startsWith([])).toBeUndefined()
})

// An idea needs two different things.
it('never opens a new idea with what that is about', () => {
  const opensWith = (aims: Aim<{ id: string }>[], last?: number) => {
    const aim = startAim(aims, { last, isApp: false, except: PRICING })
    return aim && listed([aim])[0][0]
  }
  const aims = aimsOf([], goals)
  expect(opensWith(aims)).toBe('g2')
  expect(opensWith(aims, digestOf(aims[1].key))).toBe('g2')
  expect(opensWith(aimsOf([], [goals[0]]))).toBe('back')
  // Then the form says so.
  expect(opensWith(aimsOf([], [goals[0]], false))).toBe('g1')
})

// Somebody wrote an idea about it down all the same.
it('opens with something else where hardly anybody could be known again, unless it was left with that', () => {
  const few = (verdict: Verdict) =>
    idea({
      ...about('a'),
      test: test(verdict, { comparison: SHARES, arrivalCount: 40n, reachedCount: 3n, cookielessCount: 9000n }),
    })
  const waits = few(Verdict.NEEDS_MORE_PEOPLE)
  expect(startsWith(aimsOf([waits], goals))).toBe('g1')
  expect(startsWith(aimsOf([waits, about('b', reaching(CALL))], goals))).toBe('g2')
  expect(startsWith(aimsOf([waits], goals), 'return')).toBe('back')
  expect(startsWith(aimsOf([waits], []))).toBe('back')
  // There is something to try after all.
  expect(startsWith(aimsOf([few(Verdict.HOLDS_UP)], goals))).toBe('back')
})

describe('what pug tried by itself', () => {
  it('stands behind the ideas about the same', () => {
    const forBack = searched(BACK, 'x', 'y')
    const forCall = searched(reaching(CALL), 'z')
    const aims = aimsOf([about('a'), about('b', reaching(CALL))], goals, true, [forBack, forCall])
    expect(listed(aims)).toEqual([
      ['back', ['a', 'x', 'y']],
      ['g1', []],
      ['g2', ['b', 'z']],
    ])
    expect(aims.map(({ search }) => search)).toEqual([forBack, undefined, forCall])
    const [{ ideas }] = aims
    expect(ideas.map(idea => isFound(aims[0], idea))).toEqual([false, true, true])
  })

  // Somebody has written it down since.
  it('stands there once where the project has it as an idea of its own', () => {
    const [aim] = aimsOf([about('x')], [], true, [searched(BACK, 'x', 'y')])
    expect(aim.ideas.map(({ id }) => id)).toEqual(['x', 'y'])
    expect(aim.ideas.map(idea => isFound(aim, idea))).toEqual([false, true])
  })

  // As with an idea, by a newer server.
  it('makes no choice of what this build has no words for', () => {
    expect(listed(aimsOf([], goals, true, [searched(create(OutcomeSchema), 'x')]))).toEqual([
      ['back', []],
      ['g1', []],
      ['g2', []],
    ])
  })

  it('makes no choice of coming back where nobody can be recognized', () => {
    const searches = [searched(BACK), searched(reaching(CALL), 'z')]
    expect(listed(aimsOf([], goals, false, searches))).toEqual([
      ['g1', []],
      ['g2', ['z']],
    ])
  })

  it('keeps its choice where the goals could not be read', () => {
    const aims = aimsOf<(typeof goals)[number]>([], undefined, true, [searched(reaching(CALL), 'z')])
    expect(listed(aims)).toEqual([
      ['back', []],
      ['click', ['z']],
    ])
  })

  // The page still has the last answer when somebody comes from the goals.
  it('goes with its goal', () => {
    const paid = reaching({ kind: 'paid' })
    const searches = [searched(reaching(CALL), 'z'), searched(paid, 'y')]
    expect(listed(aimsOf([], goals, false, searches))).toEqual([
      ['g1', []],
      ['g2', ['z']],
    ])
    expect(listed(aimsOf([about('b', paid)], goals, false, searches)).at(-1)).toEqual(['paid', ['b']])
  })

  // The server counts when it is asked, and not when it searched, which can be a week ago.
  it('counts everything once that was tried', () => {
    const count = (ideas: Idea[], triedCount: bigint) => {
      const last = search({ finds: [waiting('x'), waiting('y')], triedCount })
      return triedFor(aimsOf(ideas, [], true, [last])[0])
    }
    expect(count([], 2n)).toBe(2)
    // Somebody has written it down after the search, and before the page asked.
    const since = idea({ ...waiting('a'), createTime: at('2026-09-19') })
    expect(count([since], 3n)).toBe(3)
    // Another one, or what pug had found, while the page is open.
    expect(count([since, waiting('b')], 3n)).toBe(4)
    expect(count([since, waiting('x')], 3n)).toBe(3)
    // Not tested yet.
    expect(count([about('a')], 2n)).toBe(2)
    // Three more are the project's own, and its list could not be loaded since.
    expect(count([], 5n)).toBe(5)
  })

  // Who may only look could write nothing down where nobody has looked either.
  it('is enough of a choice for who may only look', () => {
    const aims = aimsOf([about('b', reaching({ kind: 'paid' }))], goals, true, [searched(reaching(CALL))])
    expect(listed(choicesOf(aims, false))).toEqual([
      ['g2', []],
      ['paid', ['b']],
    ])
    expect(choicesOf(aims, true)).toBe(aims)
  })

  it('opens the page with what it found something to try for', () => {
    const found = search({ outcome: reaching(CALL), finds: [worth('z', reaching(CALL))] })
    expect(startsWith(aimsOf([about('a')], goals, true, [searched(BACK, 'x'), found]))).toBe('g2')
  })

  // Nearly every result has some of that.
  it('opens the page with nothing that it can not say yet', () => {
    const searches = [searched(BACK, 'x'), searched(reaching(PRICING), 'y'), searched(reaching(CALL), 'z')]
    expect(startsWith(aimsOf([], goals, true, searches))).toBe('g1')
    expect(startsWith(aimsOf([], goals, true, searches), undefined, true)).toBe('back')
    expect(startsWith(aimsOf([about('b', reaching(CALL))], goals, true, searches))).toBe('g2')
  })
})
