import { create, createRegistry, getOption, type MessageInitShape } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it } from 'vitest'
import { field as fieldRules } from '@/api/genproto/buf/validate/validate_pb'
import {
  file_common_v1_filter_schema,
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { file_common_v1_filters } from '@/api/genproto/common/v1/filters_pb'
import {
  EventExplorerSort,
  EventExplorerSortDirection,
  EventExplorerSortPropertySchema,
  file_shared_activity_v1_activity,
  GetEventExplorerRequestSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { SortDirection, SortTarget } from '@/components/event-filters/sort-options'
import { toProtoTimeRange } from '@/lib/timestamp'
import {
  clampEventSort,
  columnHeaderSort,
  EVENT_SORT_PROPERTIES,
  type EventSort,
  eventSortParamValue,
  eventSortRequest,
  eventSortValueKind,
  parseEventSortParam,
  SORTED_EVENTS_LIMIT,
  sortedTableColumn,
  sortRangeReason,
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

// GetEventExplorer is unary, so the transport runs these rules in the browser before sending: a request they
// refuse never leaves, and the list shows an error instead.
const validator = createValidator({
  registry: createRegistry(file_shared_activity_v1_activity, file_common_v1_filters, file_common_v1_filter_schema),
})
const validity = (request: MessageInitShape<typeof GetEventExplorerRequestSchema>) =>
  validator.validate(GetEventExplorerRequestSchema, create(GetEventExplorerRequestSchema, request)).kind

describe('the events sort', () => {
  // Read off the generated rule, so the page can't offer a name the server refuses or miss one it adds.
  it('offers exactly the properties the server sorts by', () => {
    const rules = getOption(EventExplorerSortPropertySchema.field.property, fieldRules)
    const accepted = rules.type.case === 'string' ? rules.type.value.in : []
    expect(Object.keys(EVENT_SORT_PROPERTIES).sort()).toEqual([...accepted].sort())
  })

  it('asks for newest first with no sort fields', () => {
    expect(eventSortRequest(newestFirst)).toEqual({})
  })

  it.each([
    [
      'oldest first',
      oldestFirst,
      { sort: EventExplorerSort.TIME, sortDirection: EventExplorerSortDirection.ASCENDING },
    ],
    [
      'the event name Z to A',
      eventZtoA,
      { sort: EventExplorerSort.KIND, sortDirection: EventExplorerSortDirection.DESCENDING },
    ],
    [
      '$country A to Z',
      country,
      {
        sort: EventExplorerSort.PROPERTY,
        sortDirection: EventExplorerSortDirection.ASCENDING,
        sortProperty: { property: '$country', source: PropertySource.AUTO },
      },
    ],
  ])('asks for %s', (_, sort, request) => {
    expect(eventSortRequest(sort)).toEqual(request)
  })

  it('asks a sort other than time for no more than the server returns', () => {
    expect(validity({ ...eventSortRequest(eventAtoZ), pageSize: SORTED_EVENTS_LIMIT })).toBe('valid')
    expect(validity({ ...eventSortRequest(eventAtoZ), pageSize: SORTED_EVENTS_LIMIT + 1 })).toBe('invalid')
    // Time still pages on tokens, at any page size the server allows.
    expect(validity({ ...eventSortRequest(oldestFirst), pageSize: 1000, pageToken: 't1' })).toBe('valid')
  })

  // Which of the 28 sorts the server's own rule refuses over a range, and which the page greys out over it.
  const names = Object.keys(EVENT_SORT_PROPERTIES)
  const refused = (range: TimeRange | undefined) =>
    names.filter(
      name =>
        validity({
          ...eventSortRequest(property(name)),
          pageSize: SORTED_EVENTS_LIMIT,
          timeRange: toProtoTimeRange(range),
        }) === 'invalid',
    )
  const reasoned = (range: TimeRange | undefined) => names.filter(name => sortRangeReason(name, range) !== null)

  // The server holds seven long-valued fields to 361 hours. Read through its own rule, so the page greys out
  // exactly the sorts it would refuse, at exactly its boundary.
  it('refuses exactly what the server holds to 361 hours', () => {
    const HOUR = 60 * 60 * 1000
    const to = new Date('2026-12-04T12:00:00Z')
    const spanning = (ms: number) => ({ from: new Date(to.getTime() - ms), to })
    const seven = ['$url', '$pathname', '$referrer', '$pageTitle', '$browserVersion', '$city', '$osVersion'].sort()

    expect(refused(undefined).sort()).toEqual(seven)
    expect(reasoned(undefined).sort()).toEqual(seven)
    expect(refused(spanning(361 * HOUR))).toEqual([])
    expect(reasoned(spanning(361 * HOUR))).toEqual([])
    expect(refused(spanning(361 * HOUR + 1)).sort()).toEqual(seven)
    expect(reasoned(spanning(361 * HOUR + 1)).sort()).toEqual(seven)
    // The reason names the preset the cap is sized for, in granularity's words, rather than 361 hours.
    expect(sortRangeReason('$url', undefined)).toBe('Needs a time range of at most 14 days')
  })

  // Last 14 days starts at a local midnight, so it runs longest late on a day the clocks go back: in New York on
  // 2026-11-01, from midnight on Oct 18 (EDT) to the last millisecond of Nov 1 (EST), 361 hours less one.
  it('sorts Last 14 days by any of the 28, even late on a day the clocks go back', () => {
    const lastFourteenDays = { from: new Date('2026-10-18T04:00:00Z'), to: new Date('2026-11-02T04:59:59.999Z') }
    expect(refused(lastFourteenDays)).toEqual([])
    expect(reasoned(lastFourteenDays)).toEqual([])
  })

  // The page's range isn't in the link and every load starts at Last 30 days, so a capped sort can't come back.
  it('keeps a capped sort out of the link', () => {
    expect(eventSortParamValue(property('$url'))).toBeUndefined()
    expect(parseEventSortParam('{"property":"$url","dir":"asc"}')).toBeUndefined()
    expect(clampEventSort(property('$url'), undefined)).toEqual(newestFirst)
    const week = { from: new Date('2026-11-27T00:00:00Z'), to: new Date('2026-12-04T00:00:00Z') }
    expect(clampEventSort(property('$url'), week)).toEqual(property('$url'))
    expect(clampEventSort(country, undefined)).toEqual(country)
  })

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
