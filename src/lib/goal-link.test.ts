import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  type PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import { buttonEvent, pageEvent, plainEvent, screenEvent } from '@/test/goal-events'
import { canBeGoal, goalHref, ideaHref, readGivenEvent, sizeViolation } from './goal-link'
import { QUERY_LIMITS } from './query-limits'

const { AUTO, CUSTOM, PROFILE, SESSION_ENTRY, SESSION_EXIT } = PropertySource
const { BETWEEN, EQUALS, IN, IS_SET, NOT_IN } = FilterOperator
type Filter = MessageInitShape<typeof PropertyFilterSchema>

const event = (kind: string, ...filters: Filter[]) => create(EventFilterSchema, { kind, filters })
const plan = (value: string, source = CUSTOM): Filter => ({ property: 'plan', source, operator: EQUALS, value })
const many = (most = 0) => Array.from({ length: most + 1 }, (_, i) => plan(`${i}`))
// Each value fits a filter, but a goal's event has 8 KiB for all of them.
const skus = (count: number, letter = '-') =>
  event('purchase', {
    property: 'sku',
    source: CUSTOM,
    operator: IN,
    values: Array.from({ length: count }, (_, i) => `${i}`.padEnd(500, letter)),
  })

const ORDER = event(
  'purchase',
  plan('pro'),
  { property: 'amount', source: CUSTOM, operator: BETWEEN, values: ['10', '20'] },
  { property: 'coupon', source: CUSTOM, operator: IS_SET },
  { property: '$country', source: AUTO, operator: NOT_IN, values: ['IN', 'NP'] },
)

describe('an event', () => {
  it.each<[string, EventFilter]>([
    ['a page', pageEvent('/pricing', '/pricing/')],
    ['a button', buttonEvent('Book a call')],
    ['a screen', screenEvent('Checkout')],
    ['a value with what divides an address', event('purchase', plan('50% & C# + D/E?=[é]'))],
    ['any of its kind', event('purchase')],
    ['one with filters', ORDER],
    ['one with long filters', skus(15)],
  ])('can be a goal or an idea, and reaches their pages as it is: %s', (_, each) => {
    expect(canBeGoal(each)).toBe(true)

    for (const [page, href] of [
      ['/goals', goalHref(each)],
      ['/ideas', ideaHref(each)],
    ]) {
      // Behind the hash: a browser sends a server all that is before it.
      const [sent, hash] = href.split('#')
      expect(sent).toBe(page)
      const read = readGivenEvent(`#${hash}`)
      expect(read && plainEvent(read)).toEqual(plainEvent(each))
    }
  })

  it.each<[string, EventFilter]>([
    ['has no name', event('')],
    ['goes by what a person is', event('purchase', plan('pro', PROFILE))],
    ['goes by where a visit began', event('purchase', plan('pro', SESSION_ENTRY))],
    ['goes by where a visit ended', event('purchase', plan('pro', SESSION_EXIT))],
    // No goal counts bots.
    ['is something only bots do', event('crawler_request')],
    [
      'goes by what only bots have',
      event('page_view', { property: '$bot', source: AUTO, operator: EQUALS, value: '1' }),
    ],
    ['has more filters than the server takes', event('purchase', ...many(QUERY_LIMITS.eventFilters))],
    ['has a longer value than it takes', event('purchase', plan('a'.repeat((QUERY_LIMITS.valueLength ?? 0) + 1)))],
    ['takes more room than a goal has', skus(17)],
    ['takes more room than a goal has, in letters of three bytes', skus(6, 'あ')],
    // Its address would lose that filter, and lead to every purchase.
    ['has an operator of a newer build', event('purchase', { ...plan('pro'), operator: 99 as FilterOperator })],
  ])('cannot be a goal where it %s', (_, each) => {
    expect(canBeGoal(each)).toBe(false)
  })
})

// A form says so beside itself, and before anything is sent.
it.each<[string, EventFilter, string | undefined]>([
  ['no filters', event('purchase'), undefined],
  ['filters that fit', ORDER, undefined],
  ['long ones that fit', skus(15), undefined],
  [
    'too many of them',
    event('purchase', ...many(QUERY_LIMITS.eventFilters)),
    `An event can have at most ${QUERY_LIMITS.eventFilters} filters`,
  ],
  ['too long a value', event('purchase', plan('a'.repeat(1025))), 'A value can be at most 1,024 characters'],
  ['too long ones together', skus(17), 'The filters are too long. Use fewer or shorter values.'],
  ['too many bytes in fewer letters', skus(6, 'あ'), 'The filters are too long. Use fewer or shorter values.'],
])('says why the server would refuse an event for its size, with %s', (_, each, why) => {
  expect(sizeViolation(each)).toBe(why)
})

// A saved event has several, which the server keeps together.
it('says so of events that are too long only together', () => {
  expect(sizeViolation(skus(7), skus(7))).toBeUndefined()
  expect(sizeViolation(skus(9), skus(9))).toBe('The filters are too long. Use fewer or shorter values.')
  expect(sizeViolation(event('purchase'), event('purchase', plan('a'.repeat(1025))))).toBe(
    'A value can be at most 1,024 characters',
  )
})

it.each(['', '#top'])('is none in an address without one: "%s"', hash => {
  expect(readGivenEvent(hash)).toBeUndefined()
})
