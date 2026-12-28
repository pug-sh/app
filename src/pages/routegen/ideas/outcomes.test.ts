import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { OutcomeSchema, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent, pageEvent } from '@/test/goal-events'
import { BACK, EXPORTED, INVITED, idea, reaching, test, UNTESTED, WAITING } from '@/test/ideas'
import { type IdeaSection, inOrder, sectionsOf } from './outcomes'

const PRICING = pageEvent('/pricing', '/pricing/')
const CALL = buttonEvent('Book a call')
const goals = [
  { id: 'g1', event: PRICING },
  { id: 'g2', event: CALL },
]
const about = (id: string, outcome = BACK) => idea({ id, event: { kind: `did_${id}` }, outcome })
const listed = (...sections: IdeaSection<{ id: string }>[]) =>
  sections.map(({ goal, ideas }) => [goal?.id, ideas.map(({ id }) => id)])

it('puts coming back first, then the goals in their order, then any other event', () => {
  const ideas = [
    about('a', reaching({ kind: 'paid' })),
    about('b', reaching(CALL)),
    about('c', reaching(PRICING)),
    about('d', reaching({ kind: 'rated' })),
    about('e'),
    about('f', reaching(CALL)),
  ]
  expect(listed(...sectionsOf(ideas, goals))).toEqual([
    [undefined, ['e']],
    ['g1', ['c']],
    ['g2', ['b', 'f']],
    [undefined, ['a']],
    [undefined, ['d']],
  ])
})

it('finds the goal however its filters were ordered', () => {
  const plan = { property: 'plan', operator: FilterOperator.EQUALS, value: 'pro' }
  const country = { property: '$country', operator: FilterOperator.EQUALS, value: 'NP' }
  const signup = (...filters: MessageInitShape<typeof PropertyFilterSchema>[]) =>
    create(EventFilterSchema, { kind: 'signup', filters })
  const ideas = [about('a', reaching(signup(plan, country)))]
  expect(listed(...sectionsOf(ideas, [{ id: 'g4', event: signup(country, plan) }]))).toEqual([['g4', ['a']]])
})

it('keeps ideas about one event together after its goal is gone', () => {
  const ideas = [about('a', reaching(CALL)), about('b'), about('c', reaching(CALL))]
  expect(listed(...sectionsOf(ideas, []))).toEqual([
    [undefined, ['b']],
    [undefined, ['a', 'c']],
  ])
})

// A newer server can know outcomes that this build has no words for.
it('leaves out an idea about something it cannot name', () => {
  expect(sectionsOf([idea({ ...UNTESTED, outcome: create(OutcomeSchema) })], goals)).toEqual([])
})

// Ideas are tested over 90 days or a year, so their tests saw different people.
it('counts those who came by the test that saw most of them', () => {
  const seen = (id: string, arrivalCount: bigint) =>
    idea({ ...about(id), test: test(Verdict.NO_DIFFERENCE, { arrivalCount }) })
  const [section] = sectionsOf([seen('a', 90n), UNTESTED, seen('b', 400n), seen('c', 0n)], goals)
  expect(section.test?.arrivalCount).toBe(400n)
  expect(sectionsOf([UNTESTED], goals)[0].test).toBeUndefined()
})

it('has a test that saw nobody where there is no other', () => {
  const nobody = idea({ ...about('a'), test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 0n }) })
  expect(sectionsOf([UNTESTED, nobody], goals)[0].test?.arrivalCount).toBe(0n)
})

it('puts what holds up first, and what needs people last', () => {
  const other = idea({ ...EXPORTED, id: 'i5', test: test(Verdict.OTHER_WAY) })
  const ideas = [WAITING, other, UNTESTED, EXPORTED, INVITED]
  expect(inOrder(ideas, []).map(({ id }) => id)).toEqual(['i1', 'i5', 'i2', 'i3', 'i4'])
})

it('keeps the ones just written on top, the last one first', () => {
  const ideas = [WAITING, UNTESTED, EXPORTED, INVITED]
  expect(inOrder(ideas, ['i3', 'i4']).map(({ id }) => id)).toEqual(['i4', 'i3', 'i1', 'i2'])
})
