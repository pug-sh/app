import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { createEntry } from '@/hooks/use-event-filters'
import {
  cohortMetricsColumns,
  cohortMetricsHint,
  cohortMetricsMissing,
  holdsMoney,
  onlyCurrency,
  shadeOf,
  shadeTop,
  totalsFall,
} from './cohort-metrics'

const { HOUR, DAY, WEEK, MONTH } = Granularity

describe('cohortMetricsColumns', () => {
  const firstWeek = [0, 1, 2, 3, 4, 5, 6, 7]

  it('shows the first week whole, then further and further apart', () => {
    expect(cohortMetricsColumns(DAY, 91, '$5.59').columns).toEqual([...firstWeek, 14, 21, 30, 45, 60, 90])
  })

  // A sheet can't be scrolled: the last column was cut off it, which says most.
  it.each([
    ['$5.59', [0, 1, 3, 7, 14, 30, 60, 90], [0, 1, 2, 3, 5, 6, 7, 14, 21, 30, 45, 60, 90]],
    ['$999.99', [0, 1, 3, 7, 30, 60, 90], [0, 1, 2, 3, 7, 14, 21, 30, 60, 90]],
    ['US$ 999,99', [0, 1, 7, 30, 90], [0, 1, 3, 7, 14, 30, 60, 90]],
  ])('keeps for paper what says most and fits with numbers like %s', (longest, upright, onItsSide) => {
    const columns = cohortMetricsColumns(DAY, 91, longest)
    expect(columns.upright).toEqual(new Set(upright))
    expect(columns.onItsSide).toEqual(new Set(onItsSide))
  })

  // "0.46" and "<0.1%" stand in a table whose highest is "2" or "9%".
  it('leaves room for the longer of the small numbers', () => {
    expect(cohortMetricsColumns(DAY, 91, '9%')).toEqual(cohortMetricsColumns(DAY, 91, '$5.59'))
  })

  it.each([
    [HOUR, [0, 1, 6, 24, 48]],
    [DAY, [0, 1, 7, 30, 90]],
    [WEEK, [0, 1, 4, 12, 52]],
    [MONTH, [0, 1, 6, 12, 24]],
  ])('keeps the last column on the narrowest sheet, for granularity %s', (granularity, upright) => {
    expect(cohortMetricsColumns(granularity, 1000, 'US$ 999,99').upright).toEqual(new Set(upright))
  })

  it('ends where the values do', () => {
    expect(cohortMetricsColumns(DAY, 30, '$5.59').columns).toEqual([...firstWeek, 14, 21])
    expect(cohortMetricsColumns(DAY, 3, '$5.59').columns).toEqual([0, 1, 2])
  })

  // As for today alone by day, which has people and no value yet.
  it('has a first column even without a value', () => {
    expect(cohortMetricsColumns(DAY, 0, '$0.00').columns).toEqual([0])
  })

  it.each([
    [HOUR, 'hours'],
    [DAY, 'days'],
    [WEEK, 'weeks'],
    [MONTH, 'months'],
  ])('goes as far as the line under the form says, by %s', (granularity, unit) => {
    const last = cohortMetricsColumns(granularity, 1000, '$5.59').columns.at(-1)
    expect(cohortMetricsHint(granularity)).toContain(`, at most ${last} ${unit} after the start.`)
  })
})

it("leaves the limit out of the line where the unit isn't known", () => {
  expect(cohortMetricsHint()).toBe(
    "People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now.",
  )
})

describe('cohortMetricsMissing', () => {
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const inGoa = { property: '$region', operator: FilterOperator.EQUALS, value: 'Goa' }
  const signUp = { event: { kind: 'signup' } }
  const purchase = { event: { kind: 'purchase' } }
  const asked = (events: { event: object; aggregation?: AggregationType; aggregationProperty?: string }[]) =>
    cohortMetricsMissing(create(InsightQuerySpecSchema, { insightType: InsightType.COHORT_METRICS, events }))

  it('waits for both events', () => {
    expect(cohortMetricsMissing(undefined)).toBeUndefined()
    expect(asked([])).toBe('events')
    expect(asked([signUp])).toBe('events')
    expect(asked([signUp, { event: {}, aggregation: SUM, aggregationProperty: 'amount' }])).toBe('events')
    expect(asked([signUp, purchase])).toBeUndefined()
  })

  it('waits for the property of a sum, and for none otherwise', () => {
    expect(asked([signUp, { ...purchase, aggregation: SUM }])).toBe('property')
    expect(asked([signUp, { ...purchase, aggregation: SUM, aggregationProperty: ' ' }])).toBe('property')
    expect(asked([signUp, { ...purchase, aggregation: SUM, aggregationProperty: 'amount' }])).toBeUndefined()
    expect(asked([signUp, { ...purchase, aggregation: TOTAL }])).toBeUndefined()
    expect(asked([signUp, { ...purchase, aggregation: UNIQUE_USERS }])).toBeUndefined()
  })

  // An assistant can save one.
  it('takes an event that is only a filter', () => {
    expect(asked([{ event: { filters: [inGoa] } }, purchase])).toBeUndefined()
  })

  it('has nothing to say about another chart', () => {
    const funnel = create(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL, events: [signUp] })
    expect(cohortMetricsMissing(funnel)).toBeUndefined()
  })
})

// A purchase in dollars has a quantity too, and the answer names its currency either way.
describe('holdsMoney', () => {
  it.each(['amount', 'price', 'discount_amount', 'total_price', 'orderTotal', 'Net Revenue', 'taxes', 'CART_VALUE'])(
    'takes %s for money',
    property => expect(holdsMoney(property)).toBe(true),
  )

  it.each(['quantity', 'item_count', 'itemCount', 'total_items', 'discount_percent', 'tax_rate'])(
    "doesn't take %s for money",
    property => expect(holdsMoney(property)).toBe(false),
  )

  it.each(['nights', 'gmv', 'total_weight', 'importe', 'сумма', ''])("can't tell from “%s”", property =>
    expect(holdsMoney(property)).toBeUndefined(),
  )
})

describe('the shades', () => {
  it('start the darkest at the highest value', () => {
    expect(shadeTop([[1, 1.5], [1, 2.5], [2]])).toBe(2.5)
  })

  // One large order would otherwise leave every other row in the palest.
  it('start it at three times the middle row, where one row stands out', () => {
    expect(shadeTop([[1], [1.5, 2], [43.5], [2.5], [1.5]])).toBe(6)
  })

  it('leave days that brought nothing out of the middle', () => {
    expect(shadeTop([[0], [0], [0], [2], [2.4]])).toBe(2.4)
  })

  it('have no darkest without a value above nothing', () => {
    expect(shadeTop([])).toBe(0)
    expect(shadeTop([[]])).toBe(0)
    expect(shadeTop([[0, 0], [-3]])).toBe(0)
  })

  it('go from 1 to 7', () => {
    expect([0, 1, 2, 3.5, 6.9, 7, 30].map(value => shadeOf(value, 7))).toEqual([1, 2, 3, 4, 7, 7, 7])
    expect([shadeOf(-2, 7), shadeOf(0, 0), shadeOf(-2, 0)]).toEqual([1, 1, 1])
  })
})

describe('totalsFall', () => {
  it('sees a value lower than the one before it, in any row', () => {
    expect(totalsFall([[1, 2, 2, 3], [4]])).toBe(false)
    expect(
      totalsFall([
        [1, 2],
        [3, 2.9, 4],
      ]),
    ).toBe(true)
  })

  // Three people who paid 9.99 each come to 9.990000000000002 a person, two of them to 9.99.
  it("doesn't take what adding up leaves over for a fall", () => {
    expect(totalsFall([[(9.99 + 9.99 + 9.99) / 3, (9.99 + 9.99) / 2]])).toBe(false)
  })
})

describe('onlyCurrency', () => {
  const single = (property: string, value: string): ActiveFilter => ({
    kind: 'single',
    property,
    source: PropertySource.CUSTOM,
    operator: FilterOperator.EQUALS,
    value,
  })
  const inDollars = {
    kind: 'multi',
    property: 'currency',
    source: PropertySource.CUSTOM,
    operator: FilterOperator.IN,
    values: ['USD', 'usd'],
  }

  // The server reads both as USD, and a filter goes by the letter.
  it('filters the event to the code in both its spellings', () => {
    const purchase = createEntry('purchase', {
      filters: [single('plan', 'pro')],
      aggregation: AggregationType.SUM,
      aggregationProperty: 'amount',
    })
    expect(onlyCurrency(purchase, 'USD')).toEqual({ ...purchase, filters: [single('plan', 'pro'), inDollars] })
  })

  it('takes the place of a currency filter that is there', () => {
    const purchase = createEntry('purchase', { filters: [single('currency', 'eur'), single('plan', 'pro')] })
    expect(onlyCurrency(purchase, 'USD').filters).toEqual([single('plan', 'pro'), inDollars])
  })
})
