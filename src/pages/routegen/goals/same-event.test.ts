import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  EventFilterSchema,
  FilterOperator,
  type PropertyFilter,
  type PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import { sameEvent } from './same-event'

describe('two events', () => {
  const event = (filter: MessageInitShape<typeof PropertyFilterSchema> = {}) =>
    create(EventFilterSchema, {
      kind: 'signup',
      filters: [{ property: 'plan', operator: FilterOperator.IN, values: ['pro'], ...filter }],
    })

  // The app writes an empty value beside a list, and always a source. What the server sends can lack both.
  it('are the same with a field left out of one', () => {
    expect(sameEvent(event(), event({ value: '', source: PropertySource.CUSTOM }))).toBe(true)
  })

  // An assistant can send a page's two paths the other way round.
  it.each([FilterOperator.IN, FilterOperator.NOT_IN])('are the same with a list in another order: %i', operator => {
    const plans = (...values: string[]) => event({ operator, values })
    expect(sameEvent(plans('pro', 'team'), plans('team', 'pro'))).toBe(true)
  })

  // All of them have to match.
  it('are the same with their filters in another order', () => {
    const [plan] = event().filters
    const [seats] = event({ property: 'seats' }).filters
    const signup = (...filters: PropertyFilter[]) => create(EventFilterSchema, { kind: 'signup', filters })
    expect(sameEvent(signup(plan, seats), signup(seats, plan))).toBe(true)
  })

  it.each([
    ['kind', create(EventFilterSchema, { ...event(), kind: 'login' })],
    ['property', event({ property: 'seats' })],
    ['operator', event({ operator: FilterOperator.NOT_IN })],
    ['values', event({ values: ['pro', 'team'] })],
    ['value', event({ value: 'pro' })],
    ["holder, a person's property", event({ source: PropertySource.PROFILE })],
    ['holder, the first page of the visit', event({ source: PropertySource.SESSION_ENTRY })],
    ['number of filters', create(EventFilterSchema, { kind: 'signup' })],
    ['presence', undefined],
  ])('differ by their %s', (_, other) => {
    expect(sameEvent(event(), other)).toBe(false)
  })

  it('differ by the end of the visit that a filter is about', () => {
    const { SESSION_ENTRY, SESSION_EXIT } = PropertySource
    expect(sameEvent(event({ source: SESSION_ENTRY }), event({ source: SESSION_EXIT }))).toBe(false)
  })

  it('differ by the two ends of a range', () => {
    const between = (...values: string[]) => event({ property: 'seats', operator: FilterOperator.BETWEEN, values })
    expect(sameEvent(between('1', '5'), between('5', '1'))).toBe(false)
  })
})
