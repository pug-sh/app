import { create, equals, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListRequestSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { type FunnelPeople, funnelCondition, readFunnelPeople, stepsOf, writeFunnelPeople } from './funnel-people'
import { limitViolation } from './query-limits'

type SpecInit = MessageInitShape<typeof InsightQuerySpecSchema>
const funnel = (init: SpecInit = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    events: ['product_viewed', 'added_to_cart', 'payment_started', 'order_paid'].map(kind => ({ event: { kind } })),
    ...init,
  })

const CHECKOUT = funnel()
const byMethodAt = (breakdownStep: number) => funnel({ breakdowns: [{ property: 'payment_method' }], breakdownStep })
const BY_METHOD = byMethodAt(3)
const BY_COUNTRY = funnel({ breakdowns: [{ property: '$country' }] })
const UPI = { payment_method: 'UPI' }

const RANGE = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-28T23:59:59.999Z') }

describe('funnelCondition', () => {
  it.each<[string, FunnelPeople, { minStep?: number; maxStep?: number }]>([
    ['who completed step 3', { spec: CHECKOUT, side: 'completed', step: 3 }, { minStep: 3 }],
    ['who dropped off before it', { spec: CHECKOUT, side: 'before', step: 3 }, { minStep: 2, maxStep: 2 }],
    ['who never got to it', { spec: BY_METHOD, side: 'never', step: 3 }, { maxStep: 2 }],
  ])('asks for %s', (_, people, bounds) => {
    const asked = create(ListRequestSchema, { funnelCondition: funnelCondition(people, RANGE) })
    expect(asked.funnelCondition).toMatchObject({
      timeRange: { from: timestampFromDate(RANGE.from), to: timestampFromDate(RANGE.to) },
      breakdown: {},
    })
    // Unset, and not a 0, which is no step.
    const { minStep, maxStep } = asked.funnelCondition ?? {}
    expect({ minStep, maxStep }).toEqual({ minStep: 0, maxStep: 0, ...bounds })
    expect(asked.funnelCondition?.spec).toBe(people.spec)
    expect(limitViolation(ListRequestSchema, asked)).toBeUndefined()
  })

  it.each([UPI, { payment_method: '' }])('asks for one part of a split, by its value %j', part => {
    const condition = funnelCondition({ spec: BY_METHOD, side: 'before', step: 4, part }, RANGE)
    expect(create(ListRequestSchema, { funnelCondition: condition }).funnelCondition).toMatchObject({
      minStep: 3,
      maxStep: 3,
      breakdown: part,
    })
  })
})

describe('stepsOf', () => {
  it.each<[string, Omit<FunnelPeople, 'step'>, number[]]>([
    ['every step can be completed', { spec: CHECKOUT, side: 'completed' }, [1, 2, 3, 4]],
    ['nobody drops off before the first', { spec: CHECKOUT, side: 'before' }, [2, 3, 4]],
    ['a part of a split has all of them', { spec: BY_COUNTRY, side: 'before', part: { $country: 'IN' } }, [2, 3, 4]],
    ['one by a later step starts there', { spec: BY_METHOD, side: 'completed', part: UPI }, [3, 4]],
    ['so nobody in it dropped off before that', { spec: BY_METHOD, side: 'before', part: UPI }, [4]],
    ['never got there is about that step alone', { spec: BY_METHOD, side: 'never' }, [3]],
    ['and about none where everybody has a value', { spec: BY_COUNTRY, side: 'never' }, []],
  ])('%s', (_, people, steps) => {
    expect(stepsOf(people)).toEqual(steps)
  })
})

describe('an address', () => {
  const EVERYTHING = funnel({
    events: [
      {
        event: {
          kind: 'product_viewed',
          filters: [
            { property: 'price', source: PropertySource.CUSTOM, operator: FilterOperator.BETWEEN, values: ['5', '50'] },
            { property: '$country', source: PropertySource.AUTO, operator: FilterOperator.IN, values: ['IN', 'NP'] },
          ],
        },
      },
      { event: { kind: 'order_paid' } },
      { event: { kind: 'order_paid' } },
    ],
    // No address of Insights can say this.
    filterGroups: [
      {
        operator: LogicalOperator.OR,
        filters: ['pro', 'team'].map(value => ({
          property: 'plan',
          source: PropertySource.PROFILE,
          operator: FilterOperator.EQUALS,
          value,
        })),
      },
    ],
    filterGroupsOperator: LogicalOperator.AND,
    breakdowns: [{ property: 'payment_method' }],
    breakdownStep: 2,
    breakdownLimit: 25,
    conversionWindow: { seconds: 604800n },
    sameProperties: ['order_id'],
    includeCookieless: true,
    includeBots: true,
    includeStepTiming: true,
  })

  it.each<[string, FunnelPeople]>([
    ['every part of a query', { spec: EVERYTHING, side: 'completed', step: 3, part: { payment_method: '' } }],
    ['a plain funnel', { spec: CHECKOUT, side: 'before', step: 2 }],
    ['who never got there', { spec: BY_METHOD, side: 'never', step: 3 }],
  ])('keeps %s', (_, people) => {
    const { spec, ...read } = readFunnelPeople(writeFunnelPeople(people)) ?? {}
    const { spec: asked, ...others } = people
    expect(read).toEqual(others)
    expect(spec && equals(InsightQuerySpecSchema, spec, asked)).toBe(true)
  })

  it('takes a field of a newer version for nothing', () => {
    const written = JSON.parse(writeFunnelPeople({ spec: CHECKOUT, side: 'before', step: 2 }))
    const newer = { ...written, spec: { ...written.spec, somethingNew: { a: 1 } } }
    expect(readFunnelPeople(JSON.stringify(newer))?.step).toBe(2)
  })

  const written = (people: Record<string, unknown>, spec = CHECKOUT) => {
    const all = JSON.parse(writeFunnelPeople({ spec, side: 'before', step: 3 }))
    return JSON.stringify({ ...all, ...people })
  }
  it.each<[string, string | null]>([
    ['nothing', null],
    ['an empty one', ''],
    ['one cut short', written({}).slice(0, -20)],
    ['one that is no object', '3'],
    ['one without a query', written({ spec: undefined })],
    ['a query that is none', written({ spec: { insightType: ['a'] } })],
    ['a query of another chart', written({}, funnel({ insightType: InsightType.TRENDS }))],
    ['a side there is none of', written({ side: 'after' })],
    ['a step past the last', written({ step: 5 })],
    ['a step that is no number', written({ step: '3' })],
    ['who dropped off before the first step', written({ step: 1 })],
    ['who never got to a step that no split goes by', written({ side: 'never' })],
    ['who never got to a step that there is none of', written({ side: 'never', step: 99 }, byMethodAt(99))],
    ['who never got to the last step, which splits nothing', written({ side: 'never', step: 4 }, byMethodAt(4))],
    ['a part of a funnel without parts', written({ part: UPI })],
    ['a part without the value it is of', written({ step: 4, part: {} }, BY_METHOD)],
    ['a part by another property', written({ step: 4, part: { plan: 'pro' } }, BY_METHOD)],
    ['a part by one property too many', written({ step: 4, part: { ...UPI, plan: 'pro' } }, BY_METHOD)],
    ['a part whose value is no text', written({ step: 4, part: { payment_method: 1 } }, BY_METHOD)],
    ['all the values outside the top together', written({ step: 4, part: { payment_method: '$others' } }, BY_METHOD)],
    ['a part before the step its values are from', written({ step: 3, part: UPI }, BY_METHOD)],
  ])('is refused as %s', (_, raw) => {
    expect(readFunnelPeople(raw)).toBeUndefined()
  })
})
