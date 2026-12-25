import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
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

  it.each([
    ['kind', create(EventFilterSchema, { ...event(), kind: 'login' })],
    ['property', event({ property: 'seats' })],
    ['operator', event({ operator: FilterOperator.NOT_IN })],
    ['values', event({ values: ['pro', 'team'] })],
    ['value', event({ value: 'pro' })],
    ["holder, a person's property", event({ source: PropertySource.PROFILE })],
    ['number of filters', create(EventFilterSchema, { kind: 'signup' })],
    ['presence', undefined],
  ])('differ by their %s', (_, other) => {
    expect(sameEvent(event(), other)).toBe(false)
  })
})
