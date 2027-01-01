import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { SIGNED_UP, SIGNED_UP_KIND, TRACKED_KIND } from '@/test/saved-events'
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
    expect(asSaved(row, SIGNED_UP, row)).toMatchObject({
      id: row.id,
      kind: SIGNED_UP_KIND,
      aggregation: AggregationType.UNIQUE_USERS,
      hidden: true,
    })
  })

  // Otherwise the chart would leave out most of what the form has just counted.
  it.each([
    ['as it was', [{ property: '$pathname', operator: EQUALS, value: '/welcome' }]],
    ['with more values', [{ property: '$pathname', operator: IN, values: ['/welcome', '/welcome/'] }]],
    ['no longer', []],
  ])('loses a filter that the saved one has %s, and keeps those on a person', (_, filters) => {
    const row = createEntry('page_view', { filters: [WELCOME, GOOGLE, PRO] })
    const saved = create(SavedEventSchema, {
      id: SIGNED_UP.id,
      events: [{ kind: 'account_created' }, { kind: 'page_view', filters }],
    })
    expect(asSaved(row, saved, row).filters).toEqual([PRO])
  })

  it('keeps what it was given while the saved one was made', () => {
    const start = createEntry('page_view', { filters: [WELCOME, GOOGLE] })
    const bing = createFilter('source', CUSTOM, EQUALS, 'bing')
    const india = createFilter('$country', AUTO, EQUALS, 'IN')
    // The old one is another object where the chart was read anew.
    const row = { ...start, filters: [{ ...WELCOME }, bing, india] }
    expect(asSaved(row, SIGNED_UP, start).filters).toEqual([bing, india])
  })

  it.each([
    ['any event', ''],
    ['another saved event', TRACKED_KIND],
  ])('keeps all its filters where it had %s, with which none can start', (_, kind) => {
    const row = createEntry(kind, { filters: [GOOGLE] })
    expect(asSaved(row, SIGNED_UP, row).filters).toEqual([GOOGLE])
  })

  it.each([
    ['keeps the property of its sum where each event is its own', ['purchase'], 'amount'],
    ['loses it where another event may not have it', ['purchase', 'order_paid'], ''],
  ])('%s', (_, kinds, property) => {
    const row = createEntry('purchase', { aggregation: AggregationType.SUM, aggregationProperty: 'amount' })
    const saved = create(SavedEventSchema, { id: SIGNED_UP.id, events: kinds.map(kind => ({ kind })) })
    expect(asSaved(row, saved, row)).toMatchObject({ aggregation: AggregationType.SUM, aggregationProperty: property })
  })

  it('is no longer drawn with a line for each kind', () => {
    const row = createEntry('', { perKind: true })
    expect(asSaved(row, SIGNED_UP, row).perKind).toBeUndefined()
  })
})
