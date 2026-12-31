import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { asSaved } from './as-saved'
import { createFilter } from './filter-model'

const { AUTO, CUSTOM, PROFILE } = PropertySource
const { EQUALS, IN } = FilterOperator
const WELCOME = createFilter('$pathname', AUTO, EQUALS, '/welcome')
const PRO = createFilter('plan', PROFILE, EQUALS, 'pro')
const GOOGLE = createFilter('source', CUSTOM, EQUALS, 'google')

describe('a row whose event was saved', () => {
  it('has the saved one in its place, and keeps its id and its measure', () => {
    const row = createEntry('page_view', { aggregation: AggregationType.UNIQUE_USERS, hidden: true })
    expect(asSaved(row, SIGNED_UP)).toMatchObject({
      id: row.id,
      kind: SIGNED_UP_KIND,
      aggregation: AggregationType.UNIQUE_USERS,
      hidden: true,
    })
  })

  // Otherwise the chart would count the account_created of this page alone, which has none.
  it('loses the filters that are part of the saved one, and keeps those that narrow it further', () => {
    const row = createEntry('page_view', { filters: [WELCOME, GOOGLE, PRO] })
    expect(asSaved(row, SIGNED_UP).filters).toEqual([GOOGLE, PRO])
  })

  it('knows a filter by what it matches, in whatever order its values are', () => {
    const country = (...values: string[]) => createFilter('$country', AUTO, IN, values)
    const saved = create(SavedEventSchema, {
      id: SIGNED_UP.id,
      events: [{ kind: 'purchase', filters: [{ property: '$country', operator: IN, values: ['NP', 'IN'] }] }],
    })
    const row = createEntry('purchase', { filters: [country('IN', 'NP'), country('IN')] })
    expect(asSaved(row, saved).filters).toEqual([country('IN')])
  })

  it.each([
    ['keeps the property of its sum where each event is its own', ['purchase'], 'amount'],
    ['loses it where another event may not have it', ['purchase', 'order_paid'], ''],
  ])('%s', (_, kinds, property) => {
    const row = createEntry('purchase', { aggregation: AggregationType.SUM, aggregationProperty: 'amount' })
    const saved = create(SavedEventSchema, { id: SIGNED_UP.id, events: kinds.map(kind => ({ kind })) })
    expect(asSaved(row, saved)).toMatchObject({ aggregation: AggregationType.SUM, aggregationProperty: property })
  })

  it('is no longer drawn with a line for each kind', () => {
    expect(asSaved(createEntry('', { perKind: true }), SIGNED_UP).perKind).toBeUndefined()
  })
})
