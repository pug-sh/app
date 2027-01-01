import { create, createRegistry, type MessageInitShape } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, file_common_v1_filters } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  file_shared_profiles_v1_profiles,
  ListRequestSchema,
  type ProfileEventSummarySchema,
  ProfileListEventAggregation,
  ProfileListEventConditionSchema,
  ProfileListSort,
  ProfileSchema,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry } from '@/hooks/use-event-filters'
import { defaultRange, TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { addressRange, eventConditionRequest, eventNumbers, measureOf } from './_event'

const range = { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-03-08T00:00:00Z') }
const sumOfAmount = { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }

describe('measureOf', () => {
  it.each([
    [AggregationType.SUM, ProfileListEventAggregation.SUM],
    [AggregationType.AVG, ProfileListEventAggregation.AVG],
    [AggregationType.MIN, ProfileListEventAggregation.MIN],
    [AggregationType.MAX, ProfileListEventAggregation.MAX],
  ])('reads aggregation %s of a property as measure %s', (aggregation, measure) => {
    const entry = createEntry('purchase', { aggregation, aggregationProperty: 'amount' })
    expect(measureOf(entry)).toEqual({ aggregation: measure, property: 'amount' })
  })

  it.each([
    ['no aggregation', undefined, undefined],
    ['a total', AggregationType.TOTAL, undefined],
    ['unique users', AggregationType.UNIQUE_USERS, undefined],
    ['an average per user', AggregationType.PER_USER_AVG, undefined],
    ['a total with a property left over', AggregationType.TOTAL, 'amount'],
    ['a sum without its property', AggregationType.SUM, undefined],
    ['a sum whose property was cleared', AggregationType.SUM, ' '],
  ])('counts for %s', (_, aggregation, aggregationProperty) => {
    expect(measureOf(createEntry('purchase', { aggregation, aggregationProperty }))).toBeUndefined()
  })
})

// The list is a stream, which the transport's own check skips, so these rules would first run on the server.
describe('eventConditionRequest', () => {
  const validator = createValidator({
    registry: createRegistry(file_shared_profiles_v1_profiles, file_common_v1_filters),
  })
  const check = (request: MessageInitShape<typeof ListRequestSchema>) =>
    validator.validate(ListRequestSchema, create(ListRequestSchema, request)).kind
  const fromGoogle = createFilter('$referrerDomain', PropertySource.SESSION_ENTRY, FilterOperator.EQUALS, 'google.com')
  const endedOnCart = createFilter('$pathname', PropertySource.SESSION_EXIT, FilterOperator.EQUALS, '/cart')
  const trait: ActiveFilter = {
    kind: 'single',
    property: 'plan',
    source: PropertySource.PROFILE,
    operator: FilterOperator.NOT_EQUALS,
    value: 'pro',
  }

  it.each([
    ['a count', createEntry('purchase')],
    ['any event', createEntry('')],
    ['a sum', createEntry('purchase', sumOfAmount)],
    ['an average', createEntry('purchase', { ...sumOfAmount, aggregation: AggregationType.AVG })],
    ['a minimum', createEntry('purchase', { ...sumOfAmount, aggregation: AggregationType.MIN })],
    ['a maximum', createEntry('purchase', { ...sumOfAmount, aggregation: AggregationType.MAX })],
    ['a filter on a trait', createEntry('purchase', { filters: [trait] })],
    ['the visits it was in', createEntry('purchase', { filters: [trait, fromGoogle, endedOnCart] })],
  ])("asks for %s in a way the server's rules accept", (_, entry) => {
    expect(check({ sort: ProfileListSort.EVENT, eventCondition: eventConditionRequest(entry, range) })).toBe('valid')
  })

  // The control: the rules are live, so a request they should refuse is refused.
  it('is what a sort by the event needs', () => {
    expect(check({ sort: ProfileListSort.EVENT })).toBe('invalid')
  })

  it('keeps the event, its filters with their sources, and the exact dates', () => {
    const entry = createEntry('purchase', { filters: [trait], ...sumOfAmount })
    expect(create(ProfileListEventConditionSchema, eventConditionRequest(entry, range))).toEqual(
      create(ProfileListEventConditionSchema, {
        event: {
          kind: 'purchase',
          filters: [
            { property: 'plan', source: PropertySource.PROFILE, operator: FilterOperator.NOT_EQUALS, value: 'pro' },
          ],
        },
        timeRange: { from: { seconds: 1772323200n }, to: { seconds: 1772928000n } },
        measure: { aggregation: ProfileListEventAggregation.SUM, property: 'amount' },
      }),
    )
  })

  it('asks for the visits beside the event, which has only its own filters', () => {
    const entry = createEntry('purchase', { filters: [fromGoogle, trait, endedOnCart] })
    const { event, propertyFilters } = eventConditionRequest(entry, range)
    expect(event.filters).toEqual(toProtoFilters([trait]))
    expect(propertyFilters).toEqual(toProtoFilters([fromGoogle, endedOnCart]))
  })
})

describe('eventNumbers', () => {
  const people = (...summaries: MessageInitShape<typeof ProfileEventSummarySchema>[]) =>
    summaries.map((eventSummary, i) => create(ProfileSchema, { id: `p${i}`, eventSummary }))

  it('prints how often as the other counts are printed', () => {
    const profiles = people({ count: 1234n }, { count: 14n }, { count: 1n })
    expect(eventNumbers(profiles, createEntry('purchase'))).toEqual(['1.2K', '14', '1'])
  })

  it('prints a measure in full, with one precision down the column', () => {
    const profiles = people({ count: 3n, value: 1284.5 }, { count: 1n, value: 972 }, { count: 1n, value: 0 })
    expect(eventNumbers(profiles, createEntry('purchase', sumOfAmount))).toEqual(['1,284.50', '972.00', '0'])
  })

  // The generated type says a number either way: unset reads 0, and only its presence tells the two apart.
  it('has a dash for someone whose events hold no number, and a 0 for a sum of 0', () => {
    const profiles = people({ count: 2n, value: 0 }, { count: 2n })
    expect(eventNumbers(profiles, createEntry('purchase', sumOfAmount))).toEqual(['0', '–'])
  })
})

describe('addressRange', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-03-18T10:20:30Z') }))
  afterEach(() => void vi.useRealTimers())

  it('leaves out the dates the page starts with', () => {
    expect(addressRange(defaultRange())).toBeUndefined()
  })

  it('keeps any other preset, with its name for a reload', () => {
    const week = TIME_RANGE_PRESETS.find(({ label }) => label === 'Last 7 days')!
    const picked = { ...week.resolve(), label: week.label }
    expect(addressRange(picked)).toEqual(picked)
  })

  it('keeps dates picked by hand', () => {
    expect(addressRange(range)).toEqual(range)
  })
})
