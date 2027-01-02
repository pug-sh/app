import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { OutcomeSchema, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent, pageEvent } from '@/test/goal-events'
import { BACK, idea, reaching, SHARES, test, UNTESTED } from '@/test/ideas'
import { type Aim, aimsOf, digestOf, startAim } from './aims'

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
