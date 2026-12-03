import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import type { SortDirection, SortTarget } from '@/components/event-filters/sort-options'
import {
  columnHeaderSort,
  type EventSort,
  eventSortParamValue,
  eventSortValueKind,
  parseEventSortParam,
  sortedTableColumn,
  toEventSort,
} from './_sort'

const property = (name: string, direction: SortDirection = 'asc'): EventSort => ({
  key: { kind: 'property', property: name },
  direction,
})
const newestFirst: EventSort = { key: { kind: 'column', column: 'time' }, direction: 'desc' }
const oldestFirst: EventSort = { key: { kind: 'column', column: 'time' }, direction: 'asc' }
const eventAtoZ: EventSort = { key: { kind: 'column', column: 'event' }, direction: 'asc' }
const eventZtoA: EventSort = { key: { kind: 'column', column: 'event' }, direction: 'desc' }
const country = property('$country')

describe('the events sort', () => {
  it.each([
    ['$country', 'location'],
    ['$region', 'location'],
    ['$city', 'location'],
    ['$browser', 'platform'],
    ['$browserVersion', 'platform'],
    ['$os', 'platform'],
    ['$osVersion', 'platform'],
    ['$device', 'platform'],
    ['$platform', 'platform'],
    ['$utmSource', 'added'],
    ['$bot_score', 'added'],
    ['$mobile', 'added'],
  ])('puts the %s arrow on %s', (name, column) => {
    expect(sortedTableColumn(property(name))).toBe(column)
  })

  it('sorts by a listed System property and nothing else', () => {
    expect(toEventSort({ kind: 'property', property: '$country', source: PropertySource.AUTO }, 'asc')).toEqual(country)

    const refused: SortTarget[] = [
      { kind: 'property', property: '$screenWidth', source: PropertySource.AUTO },
      { kind: 'property', property: 'amount', source: PropertySource.CUSTOM },
      { kind: 'property', property: '$country', source: PropertySource.CUSTOM },
      { kind: 'property', property: 'plan', source: PropertySource.PROFILE },
      { kind: 'activity', id: 'views' },
    ]
    expect(refused.map(target => toEventSort(target, 'asc'))).toEqual(refused.map(() => undefined))

    expect(toEventSort({ kind: 'activity', id: 'event' }, 'desc')).toEqual(eventZtoA)
  })

  it('starts a header where its value reads best and flips the one in force', () => {
    expect(columnHeaderSort(newestFirst, 'time')).toEqual(oldestFirst)
    expect(columnHeaderSort(newestFirst, 'event')).toEqual(eventAtoZ)
    expect(columnHeaderSort(eventAtoZ, 'event')).toEqual(eventZtoA)
    expect(columnHeaderSort(country, 'time')).toEqual(newestFirst)
  })

  it('round-trips a sort through the link and writes none for the default', () => {
    expect(eventSortParamValue(newestFirst)).toBeUndefined()
    expect(eventSortParamValue(country)).toBe('{"property":"$country","dir":"asc"}')
    for (const sort of [oldestFirst, eventZtoA, country]) {
      expect(parseEventSortParam(eventSortParamValue(sort) ?? ''), JSON.stringify(sort)).toEqual(sort)
    }
  })

  it.each([
    '{"property":"$screenWidth","dir":"asc"}',
    '{"column":"views","dir":"asc"}',
    '{"column":"time"}',
    'time',
    '{',
  ])('reads %s as no sort', raw => {
    expect(parseEventSortParam(raw)).toBeUndefined()
  })

  it('words time as a date, the event name as text, and a property by its schema type', () => {
    const schema = create(GetFilterSchemaResponseSchema, {
      autoPropertyKeys: [{ name: '$bot_score', valueType: PropertyValueType.INTEGER }],
    })
    expect(eventSortValueKind(newestFirst, schema)).toBe('date')
    expect(eventSortValueKind(eventZtoA, schema)).toBe('text')
    expect(eventSortValueKind(property('$bot_score'), schema)).toBe('number')
    // Until the schema loads, a property reads as text.
    expect(eventSortValueKind(property('$bot_score'), null)).toBe('text')
    expect(eventSortValueKind(country, null)).toBe('text')
  })
})
