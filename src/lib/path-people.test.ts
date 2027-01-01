import { create, equals, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  InsightQuerySpecSchema,
  InsightType,
  UserFlowNode_Role,
  UserFlowQuery_NodeKind,
  type UserFlowQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListRequestSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { validator } from '@/network/validator'
import { type PathPeople, pathCondition, readPathPeople, writePathPeople } from './path-people'

const { UNSPECIFIED, PICKED, CAME_BACK_LATER, ARRIVED } = UserFlowNode_Role

const paths = (userFlow: MessageInitShape<typeof UserFlowQuerySchema>) =>
  create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW, userFlow })
const AFTER_PRICES = paths({
  nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
  after: { kind: 'price_list_opened' },
  maxHops: 3,
})
const step = (depth: number, label: string) => ({ depth, label, role: UNSPECIFIED })
const FAQ = step(1, 'faq_opened')
// The server counts characters, and each of these is one, though JavaScript says two.
const LONGEST = '🫘'.repeat(1024)

const RANGE = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-28T23:59:59.999Z') }

describe('pathCondition', () => {
  it.each<[string, Omit<PathPeople, 'spec'>]>([
    ['who did a step', { node: FAQ }],
    ['who did nothing after it', { node: FAQ, ended: true }],
    ['who went on from it to another', { node: FAQ, next: step(2, 'cart_added') }],
    ['who came back later', { node: { depth: 1, label: '$came_back_later', role: CAME_BACK_LATER } }],
    ['everybody', { node: { depth: 0, label: 'price_list_opened', role: PICKED } }],
    ['a step with the longest name', { node: step(1, LONGEST) }],
  ])('asks for %s, by the whole query of the chart', (_, place) => {
    const { spec, node, nextNode, ended, timeRange } = pathCondition({ spec: AFTER_PRICES, ...place }, RANGE)
    expect(spec).toBe(AFTER_PRICES)
    expect({ node, next: nextNode, ended }).toEqual({ next: undefined, ended: false, ...place })
    expect(timeRange).toMatchObject({ from: timestampFromDate(RANGE.from), to: timestampFromDate(RANGE.to) })

    const asked = create(ListRequestSchema, { pathCondition: { spec, node, nextNode, ended, timeRange } })
    expect(validator.validate(ListRequestSchema, asked).kind).toBe('valid')
  })
})

describe('an address', () => {
  const EVERYTHING = create(InsightQuerySpecSchema, {
    insightType: InsightType.USER_FLOW,
    userFlow: {
      nodeKind: UserFlowQuery_NodeKind.PROPERTY,
      nodeProperty: '$url',
      after: {
        kind: 'page_view',
        filters: [
          { property: '$url', source: PropertySource.AUTO, operator: FilterOperator.IN, values: ['/prices', '/faq'] },
        ],
      },
      before: { kind: 'purchase' },
      scope: { kind: 'page_view' },
      within: { seconds: 604_800n },
      leaveOut: ['/', '/login?next=%2F&a=1'],
      didNotArrive: true,
      maxHops: 7,
    },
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
    includeCookieless: true,
    includeBots: true,
  })

  it.each<[string, PathPeople]>([
    ['every part of a query', { spec: EVERYTHING, node: step(2, '/prices?a=1&b=%20'), ended: true }],
    ['who went on to a step', { spec: AFTER_PRICES, node: FAQ, next: step(2, 'cart_added') }],
    ['what is no step', { spec: AFTER_PRICES, node: { depth: 0, label: '', role: PICKED } }],
    // The label of a step can be any, and is no role.
    ['a step that is called as one', { spec: AFTER_PRICES, node: step(1, '$came_back_later') }],
    ['a name as long as a request takes', { spec: AFTER_PRICES, node: step(1, LONGEST) }],
  ])('keeps %s', (_, people) => {
    const { spec, ...read } = readPathPeople(writePathPeople(people)) ?? {}
    const { spec: asked, ...place } = people
    expect(read).toEqual(place)
    expect(spec && equals(InsightQuerySpecSchema, spec, asked)).toBe(true)
  })

  it('takes a field of a newer version for nothing', () => {
    const written = JSON.parse(writePathPeople({ spec: AFTER_PRICES, node: FAQ }))
    const newer = { ...written, spec: { ...written.spec, somethingNew: { a: 1 } }, somethingElse: 2 }
    expect(readPathPeople(JSON.stringify(newer))?.node).toEqual(FAQ)
  })

  const written = (people: Record<string, unknown>, spec = AFTER_PRICES) =>
    JSON.stringify({ ...JSON.parse(writePathPeople({ spec, node: FAQ })), ...people })
  it.each<[string, string | null]>([
    ['nothing', null],
    ['an empty one', ''],
    ['one cut short', written({}).slice(0, -20)],
    ['one that is no object', '3'],
    ['one without a query', written({ spec: undefined })],
    ['a query that is none', written({ spec: { insightType: ['a'] } })],
    ['a query of another chart', written({}, create(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL }))],
    ['a flow that counts visits', written({}, paths({ nodeKind: UserFlowQuery_NodeKind.EVENT_KIND }))],
    ['one without a place', written({ node: undefined })],
    ['a column before the first', written({ node: step(-1, 'faq_opened') })],
    ['a column past the last', written({ node: step(11, 'faq_opened') })],
    ['a column that is no number', written({ node: { ...FAQ, depth: '1' } })],
    ['a step without a name', written({ node: step(1, '') })],
    ['a name longer than a request takes', written({ node: step(1, `${LONGEST}s`) })],
    ['the rarer steps together, whom no list has', written({ node: step(1, '$others') })],
    ['a role there is none of', written({ node: { ...FAQ, role: 99 } })],
    ['a next step in the same column', written({ next: step(1, 'cart_added') })],
    ['a next step two columns on', written({ next: step(3, 'cart_added') })],
    ['who went on and did nothing', written({ next: step(2, 'cart_added'), ended: true })],
    ['those who are there already, who are no step', written({ node: { ...FAQ, role: ARRIVED } })],
  ])('is refused as %s', (_, raw) => {
    expect(readPathPeople(raw)).toBeUndefined()
  })
})
