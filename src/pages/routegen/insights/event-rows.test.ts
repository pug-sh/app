import { describe, expect, it } from 'vitest'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType, InsightType, RetentionMeasure } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { lifetimeValueRows, measuredAs, rowMeasure, rowsFor, rowsMeasure, totalsEntries } from './event-rows'

const { TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX } = AggregationType
const { TRENDS, FUNNEL, RETENTION, TOP_K } = InsightType
const { PER_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure

const inGoa: ActiveFilter = {
  kind: 'single',
  property: '$region',
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value: 'Goa',
}
const row = (kind: string, aggregation?: AggregationType, aggregationProperty?: string) =>
  createEntry(kind, { aggregation, aggregationProperty })
// One that a retention adds up.
const added = (kind: string, aggregation?: AggregationType, aggregationProperty?: string) =>
  createEntry(kind, { aggregation, aggregationProperty, retentionMeasure: PER_PERSON })

// `signup` for a row that counts, `unique_users of signup` or `sum of amount in purchase` for one with another measure,
// and `?` for what isn't picked yet. A `+` before what a retention adds up.
const read = (rows: EventFilterEntry[]) =>
  rows.map(({ kind, aggregation, aggregationProperty, retentionMeasure }) => {
    const plus = retentionMeasure ? '+' : ''
    if ((aggregation || TOTAL) === TOTAL) return `${plus}${kind || '?'}${aggregationProperty ?? ''}`
    const measure = AggregationType[aggregation!].toLowerCase()
    if (aggregation === UNIQUE_USERS) return `${plus}${measure} of ${kind || '?'}${aggregationProperty ?? ''}`
    return `${plus}${measure} of ${aggregationProperty || '?'} in ${kind || '?'}`
  })

describe('the two rows of a retention that adds up', () => {
  it.each<[string, EventFilterEntry[], string[]]>([
    ['a sum', [row('signup'), added('purchase', SUM, 'amount')], ['signup', '+sum of amount in purchase']],
    ['no measure', [row('signup'), added('purchase')], ['signup', '+purchase']],
    ['people', [row('signup'), added('purchase', UNIQUE_USERS)], ['signup', '+unique_users of purchase']],
    ['the sum first', [added('purchase', SUM, 'amount'), row('signup')], ['signup', '+sum of amount in purchase']],
    [
      'the sum third',
      [row('signup'), row('page_view'), added('purchase', SUM, 'amount')],
      ['signup', '+sum of amount in purchase'],
    ],
    ['one sum', [added('purchase', SUM, 'amount')], ['?', '+sum of amount in purchase']],
    ['no event yet', [row(''), added('')], ['?', '+?']],
    [
      'the same event twice',
      [row('purchase'), added('purchase', SUM, 'amount')],
      ['purchase', '+sum of amount in purchase'],
    ],
  ])('are the first event and what follows, from %s', (_, rows, expected) => {
    expect(read(rowsFor(RETENTION, rows))).toEqual(expected)
  })

  it('keep their filters, and which row is which', () => {
    const first = createEntry('signup', { filters: [inGoa] })
    const second = createEntry('purchase', { filters: [inGoa], retentionMeasure: PER_PERSON })
    expect(rowsFor(RETENTION, [second, first])).toEqual([first, second])
  })

  it('are left as they are once they are right, or writing them would never end', () => {
    for (const rows of [
      [row(''), added('')],
      [row('signup'), added('purchase', UNIQUE_USERS)],
      // Trends' own measure, for the way back to it.
      [row('signup'), added('purchase', AVG, 'amount')],
    ]) {
      expect(rowsFor(RETENTION, rows)).toBe(rows)
    }
  })
})

describe('another measure for the second event of a retention', () => {
  const sum = { aggregation: SUM, retentionMeasure: PER_PERSON }
  const cameBack = { aggregation: TOTAL }

  it('adds it up', () => {
    const [signUp, purchase] = [row('signup'), row('purchase')]
    const rows = measuredAs([signUp, purchase], sum)
    expect(read(rows)).toEqual(['signup', '+sum of ? in purchase'])
    expect(rows.map(({ id }) => id)).toEqual([signUp.id, purchase.id])
    expect(read(measuredAs(rows, { aggregation: TOTAL, retentionMeasure: IN_TOTAL }))).toEqual(['signup', '+purchase'])
  })

  it('keeps the property that Trends added up, and only for a sum', () => {
    const rows = [row('signup'), row('purchase', SUM, 'amount')]
    expect(read(measuredAs(rows, sum))).toEqual(['signup', '+sum of amount in purchase'])
    expect(read(measuredAs(rows, { ...sum, aggregation: TOTAL }))).toEqual(['signup', '+purchase'])
  })

  it('says who came back again, which needs no second event', () => {
    expect(read(measuredAs([row('signup'), added('purchase', SUM, 'amount')], cameBack))).toEqual([
      'signup',
      'purchase',
    ])
    expect(read(measuredAs([row('signup'), added('', SUM)], cameBack))).toEqual(['signup'])
  })
})

describe('the rows of a saved retention that adds up', () => {
  it.each<[string, EventFilterEntry[], string[]]>([
    ['both events', [row('signup'), row('purchase', SUM, 'amount')], ['signup', '+sum of amount in purchase']],
    // Only a draft lacks one: the server saves none.
    ['the second event alone', [row(''), row('purchase')], ['?', '+purchase']],
    ['the first event alone', [row('signup')], ['signup', '+?']],
    ['no event', [], ['?', '+?']],
  ])('are two, from %s', (_, rows, expected) => {
    const opened = totalsEntries(PER_PERSON, rows)
    expect(read(opened)).toEqual(expected)
    expect(rowsFor(RETENTION, opened)).toBe(opened)
  })
})

describe('the rows of a lifetime value', () => {
  const project = (...names: string[]) => names.map(name => ({ name, count: 1n }) as EventNameMeta)
  const SHOP = project('page_view', 'signup', 'purchase')

  it.each<[string, InsightType, EventFilterEntry[], string[]]>([
    ['an empty form', RETENTION, [], ['signup', '+sum of amount in purchase']],
    ['other events', TRENDS, [row('page_view'), row('add_to_cart')], ['signup', '+sum of amount in purchase']],
    // What the form has in its place already stays.
    ['a sum', TRENDS, [row('order', SUM, 'total')], ['signup', '+sum of total in order']],
    ['an average', TRENDS, [row('signup'), row('order', AVG, 'total')], ['signup', '+sum of total in order']],
    ['a first event', RETENTION, [row('trial'), row('add_to_cart')], ['trial', '+sum of amount in purchase']],
    ['a sum of nothing yet', RETENTION, [row('trial'), added('order', SUM)], ['trial', '+sum of amount in purchase']],
    ['a sum in total', RETENTION, [row('trial'), added('order', SUM, 'total')], ['trial', '+sum of total in order']],
  ])('are filled in over %s', (_, insightType, rows, expected) => {
    expect(read(lifetimeValueRows(insightType, rows, SHOP))).toEqual(expected)
  })

  it('are two rows, over the one that a trend added up', () => {
    const [first, second] = lifetimeValueRows(RETENTION, [row('order', SUM, 'total')], SHOP)
    expect([first.kind, second.kind]).toEqual(['order', 'purchase'])
    expect(first.id).not.toBe(second.id)
  })

  it('keep the filters that the form has on either event', () => {
    const inUSD = createFilter('currency', PropertySource.CUSTOM, FilterOperator.EQUALS, 'USD')
    const paid = createEntry('purchase', { filters: [inUSD] })
    const filtersFrom = (insightType: InsightType, first: EventFilterEntry) =>
      lifetimeValueRows(insightType, [first, paid], SHOP).map(({ kind, filters }) => [kind, filters])
    expect(filtersFrom(TRENDS, createEntry('signup', { filters: [inGoa] }))).toEqual([
      ['signup', [inGoa]],
      ['purchase', [inUSD]],
    ])
    // The same event in both rows, each with its own.
    expect(filtersFrom(RETENTION, createEntry('purchase', { filters: [inGoa] }))).toEqual([
      ['purchase', [inGoa]],
      ['purchase', [inUSD]],
    ])
  })

  it('ask for the payment where no event has a known name for it', () => {
    const events = project('signup', 'order')
    expect(read(lifetimeValueRows(TRENDS, [], events))).toEqual(['signup', '+sum of ? in ?'])
    // Unless the form has an event there, of which only the sum is new.
    for (const begun of [row('order'), added('order', SUM)]) {
      expect(read(lifetimeValueRows(RETENTION, [row('signup'), begun], events))).toEqual([
        'signup',
        '+sum of ? in order',
      ])
    }
  })

  it('count per person, whatever the chart did before', () => {
    const total = createEntry('order', { aggregation: SUM, aggregationProperty: 'total', retentionMeasure: IN_TOTAL })
    expect(rowsMeasure(RETENTION, lifetimeValueRows(RETENTION, [row('signup'), total], SHOP))).toBe(PER_PERSON)
  })
})

describe('what a row asks of its events', () => {
  const NOTHING = { aggregation: TOTAL, aggregationProperty: '' }
  const amount = { aggregation: SUM, aggregationProperty: 'amount' }

  it('is its measure on a trend and in a retention that adds up, and a count everywhere else', () => {
    const [plain, summed] = [row('purchase', SUM, 'amount'), added('purchase', SUM, 'amount')]
    expect(rowMeasure(TRENDS, plain)).toEqual(amount)
    expect(rowMeasure(RETENTION, summed)).toEqual(amount)
    // As Retention has always counted, whatever Trends measured before.
    expect(rowMeasure(RETENTION, plain)).toEqual(NOTHING)
    for (const entry of [plain, summed]) expect(rowMeasure(FUNNEL, entry)).toEqual(NOTHING)
  })

  it.each([
    ['an average per person', PER_USER_AVG, NOTHING],
    ['an average', AVG, amount],
    ['the lowest', MIN, amount],
    ['the highest', MAX, amount],
  ])('is the nearest that a retention adds up, for %s of a trend', (_, aggregation, expected) => {
    expect(rowMeasure(RETENTION, added('purchase', aggregation, 'amount'))).toEqual(expected)
  })

  // A link can hold both.
  it('names a property only to add it up', () => {
    const people = { aggregation: UNIQUE_USERS, aggregationProperty: '' }
    expect(rowMeasure(TRENDS, row('purchase', UNIQUE_USERS, 'amount'))).toEqual(people)
    expect(rowMeasure(RETENTION, added('purchase', UNIQUE_USERS, 'amount'))).toEqual(people)
  })

  // The server refuses a retention's measure on any other chart.
  it('adds up in a retention alone', () => {
    const rows = [row('signup'), added('purchase')]
    expect(rowsMeasure(RETENTION, rows)).toBe(PER_PERSON)
    expect(rowsMeasure(TRENDS, rows)).toBeUndefined()
    expect(rowsMeasure(RETENTION, [row('signup'), row('purchase', SUM, 'amount')])).toBeUndefined()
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
