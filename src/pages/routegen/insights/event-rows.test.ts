import { describe, expect, it } from 'vitest'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType, CohortMetricsBasis, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { basisOf, lifetimeValueRows, rowMeasure, rowsFor } from './event-rows'

const { TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX } = AggregationType
const { TRENDS, FUNNEL, RETENTION, TOP_K, COHORT_METRICS } = InsightType
const IN_TOTAL = CohortMetricsBasis.TOTAL
// Left out, which the server reads as per person.
const PER_PERSON = undefined

const inGoa: ActiveFilter = {
  kind: 'single',
  property: '$region',
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value: 'Goa',
}
const row = (kind: string, aggregation?: AggregationType, aggregationProperty?: string) =>
  createEntry(kind, { aggregation, aggregationProperty })

// `signup` for a row that counts, `unique_users of signup` or `sum of amount in purchase` for one with another measure,
// and `?` for what isn't picked yet.
const read = (rows: EventFilterEntry[]) =>
  rows.map(({ kind, aggregation, aggregationProperty }) => {
    if ((aggregation || TOTAL) === TOTAL) return `${kind || '?'}${aggregationProperty ?? ''}`
    const measure = AggregationType[aggregation!].toLowerCase()
    if (aggregation === UNIQUE_USERS) return `${measure} of ${kind || '?'}${aggregationProperty ?? ''}`
    return `${measure} of ${aggregationProperty || '?'} in ${kind || '?'}`
  })

describe('the two rows of a cohort metrics chart', () => {
  it.each<[string, EventFilterEntry[], string[]]>([
    ['a chart like it', [row('signup'), row('purchase', SUM, 'amount')], ['signup', 'sum of amount in purchase']],
    ['no measure', [row('signup'), row('purchase')], ['signup', 'purchase']],
    ['people', [row('signup'), row('purchase', UNIQUE_USERS)], ['signup', 'unique_users of purchase']],
    // Per person is what this chart says anyway.
    ['an average per person', [row('signup'), row('purchase', PER_USER_AVG)], ['signup', 'purchase']],
    ['an average', [row('signup'), row('purchase', AVG, 'amount')], ['signup', 'sum of amount in purchase']],
    ['the lowest', [row('signup'), row('purchase', MIN, 'amount')], ['signup', 'sum of amount in purchase']],
    ['the highest', [row('signup'), row('purchase', MAX, 'amount')], ['signup', 'sum of amount in purchase']],
    ['the sum first', [row('purchase', SUM, 'amount'), row('signup', TOTAL)], ['signup', 'sum of amount in purchase']],
    [
      'the sum third',
      [row('signup'), row('page_view'), row('purchase', SUM, 'amount')],
      ['signup', 'sum of amount in purchase'],
    ],
    ['one event', [row('signup')], ['signup', '?']],
    ['one sum', [row('purchase', SUM, 'amount')], ['?', 'sum of amount in purchase']],
    ['no event', [], ['?', '?']],
    [
      'people in both',
      [row('signup', UNIQUE_USERS), row('purchase', UNIQUE_USERS)],
      ['signup', 'unique_users of purchase'],
    ],
    ['two sums', [row('signup', SUM, 'age'), row('purchase', SUM, 'amount')], ['signup', 'sum of amount in purchase']],
    [
      'the same event twice',
      [row('purchase'), row('purchase', SUM, 'amount')],
      ['purchase', 'sum of amount in purchase'],
    ],
  ])('are the first event and what follows, from %s', (_, rows, expected) => {
    expect(read(rowsFor(COHORT_METRICS, rows))).toEqual(expected)
  })

  it('keep their filters, and which row is which', () => {
    const first = createEntry('signup', { filters: [inGoa], aggregation: UNIQUE_USERS })
    const second = createEntry('purchase', { filters: [inGoa], aggregation: PER_USER_AVG })
    const rows = rowsFor(COHORT_METRICS, [first, second])
    expect(rows.map(({ id }) => id)).toEqual([first.id, second.id])
    expect(rows.map(({ filters }) => filters)).toEqual([[inGoa], [inGoa]])
  })

  it('are left as they are once they are right, or writing them would never end', () => {
    const rows = rowsFor(COHORT_METRICS, [])
    expect(rowsFor(COHORT_METRICS, rows)).toBe(rows)
    const people = [row('signup'), row('purchase', UNIQUE_USERS)]
    expect(rowsFor(COHORT_METRICS, people)).toBe(people)
  })
})

describe('the rows of a lifetime value', () => {
  const project = (...names: string[]) => names.map(name => ({ name, count: 1n }) as EventNameMeta)
  const SHOP = project('page_view', 'signup', 'purchase')

  it.each<[string, InsightType, EventFilterEntry[], string[]]>([
    ['an empty form', COHORT_METRICS, [], ['signup', 'sum of amount in purchase']],
    ['other events', TRENDS, [row('page_view'), row('add_to_cart')], ['signup', 'sum of amount in purchase']],
    // What the form has in its place already stays.
    ['a sum', TRENDS, [row('order', SUM, 'total')], ['signup', 'sum of total in order']],
    ['an average', TRENDS, [row('signup'), row('order', AVG, 'total')], ['signup', 'sum of total in order']],
    ['a first event', COHORT_METRICS, [row('trial'), row('add_to_cart')], ['trial', 'sum of amount in purchase']],
    ['a sum of nothing yet', COHORT_METRICS, [row('trial'), row('order', SUM)], ['trial', 'sum of amount in purchase']],
  ])('are filled in over %s', (_, insightType, rows, expected) => {
    expect(read(lifetimeValueRows(insightType, rows, SHOP))).toEqual(expected)
  })

  it('ask for the payment where no event has a known name for it', () => {
    const events = project('signup', 'order')
    expect(read(lifetimeValueRows(TRENDS, [], events))).toEqual(['signup', 'sum of ? in ?'])
    const begun = [row('signup'), row('order', SUM)]
    expect(read(lifetimeValueRows(COHORT_METRICS, begun, events))).toEqual(['signup', 'sum of ? in order'])
  })

  it('count per person, whatever the chart did before', () => {
    const rows = [
      row('signup'),
      createEntry('order', { aggregation: SUM, aggregationProperty: 'total', inTotal: true }),
    ]
    expect(basisOf(COHORT_METRICS, lifetimeValueRows(COHORT_METRICS, rows, SHOP))).toBe(PER_PERSON)
  })
})

describe('numbers in total', () => {
  const counted = createEntry('purchase', { aggregation: TOTAL, inTotal: true })

  // The server refuses them from any other chart.
  it('are asked of cohort metrics alone', () => {
    const rows = [row('signup'), counted]
    expect(basisOf(COHORT_METRICS, rows)).toBe(IN_TOTAL)
    expect(basisOf(TRENDS, rows)).toBe(PER_PERSON)
    expect(basisOf(COHORT_METRICS, [row('signup'), row('purchase')])).toBe(PER_PERSON)
  })

  it('belong to the second event', () => {
    const rows = [row('signup'), counted]
    expect(rowsFor(COHORT_METRICS, rows)).toBe(rows)
    expect(rowsFor(COHORT_METRICS, [counted, row('refund')]).map(({ inTotal }) => !!inTotal)).toEqual([false, false])
  })
})

describe('what a row asks of its events', () => {
  const NOTHING = { aggregation: TOTAL, aggregationProperty: '' }
  const amount = { aggregation: SUM, aggregationProperty: 'amount' }

  it('is its measure on a trend and cohort metrics, and a count on every other chart', () => {
    for (const type of [TRENDS, COHORT_METRICS])
      expect(rowMeasure(type, row('purchase', SUM, 'amount'))).toEqual(amount)
    for (const type of [FUNNEL, RETENTION]) expect(rowMeasure(type, row('purchase', SUM, 'amount'))).toEqual(NOTHING)
  })

  // A link can hold both.
  it('names a property only to add it up', () => {
    for (const type of [TRENDS, COHORT_METRICS]) {
      const people = row('purchase', UNIQUE_USERS, 'amount')
      expect(rowMeasure(type, people)).toEqual({ aggregation: UNIQUE_USERS, aggregationProperty: '' })
    }
  })
})

describe('the rows of another chart', () => {
  it('lose those without an event', () => {
    const [signUp, purchase] = [row('signup'), row('purchase', SUM, 'amount')]
    expect(rowsFor(FUNNEL, [signUp, row('', SUM)])).toEqual([signUp])
    expect(rowsFor(TRENDS, [row(''), purchase])).toEqual([purchase])
  })

  // An assistant can save an event that is only a filter.
  it('keep one that has a filter', () => {
    const rows = [createEntry('', { filters: [inGoa] })]
    expect(rowsFor(TRENDS, rows)).toBe(rows)
  })

  it('are as many as the chart takes, the first ones', () => {
    const rows = [row('signup'), row('page_view'), row('purchase')]
    expect(read(rowsFor(RETENTION, rows))).toEqual(['signup', 'page_view'])
    expect(read(rowsFor(TOP_K, rows))).toEqual(['signup'])
    expect(rowsFor(TRENDS, rows)).toBe(rows)
  })
})
