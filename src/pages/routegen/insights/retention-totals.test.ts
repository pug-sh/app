import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { createEntry } from '@/hooks/use-event-filters'
import {
  holdsMoney,
  onlyCurrency,
  roomNeeded,
  shadeOf,
  shadeTop,
  totalsColumns,
  totalsFall,
  totalsHint,
  totalsMeasure,
  totalsMissing,
} from './retention-totals'

const { HOUR, DAY, WEEK, MONTH } = Granularity
const { UNSPECIFIED, CAME_BACK, PER_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure

// The server reads a query the same way, so that a tile an assistant saved draws what it answers.
describe('totalsMeasure', () => {
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const { RETENTION, TRENDS } = InsightType
  const [signUp, purchase] = [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }]

  it.each<[string, RetentionMeasure | undefined, InsightType, RetentionMeasure, AggregationType[]]>([
    ['who came back, as every retention did before', undefined, RETENTION, UNSPECIFIED, [TOTAL, TOTAL]],
    ['who came back to one event', undefined, RETENTION, UNSPECIFIED, [TOTAL]],
    ['who came back, by name', undefined, RETENTION, CAME_BACK, [TOTAL, TOTAL]],
    ['a sum per person, by itself', PER_PERSON, RETENTION, UNSPECIFIED, [TOTAL, SUM]],
    ['a sum per person, by name', PER_PERSON, RETENTION, PER_PERSON, [TOTAL, SUM]],
    ['a sum', IN_TOTAL, RETENTION, IN_TOTAL, [TOTAL, SUM]],
    ['how often', PER_PERSON, RETENTION, PER_PERSON, [TOTAL, TOTAL]],
    ['how many people', IN_TOTAL, RETENTION, IN_TOTAL, [TOTAL, UNIQUE_USERS]],
    ['a sum over time', undefined, TRENDS, UNSPECIFIED, [TOTAL, SUM]],
  ])('reads %s', (_, expected, insightType, retentionMeasure, aggregations) => {
    const events = aggregations.map((aggregation, i) => ({ ...[signUp, purchase][i], aggregation }))
    expect(totalsMeasure(create(InsightQuerySpecSchema, { insightType, retentionMeasure, events }))).toBe(expected)
  })
})

describe('totalsColumns', () => {
  const firstWeek = [0, 1, 2, 3, 4, 5, 6, 7]

  it('shows the first week whole, then further and further apart', () => {
    expect(totalsColumns(DAY, 91)).toEqual([...firstWeek, 14, 21, 30, 45, 60, 90])
  })

  it('ends where the values do', () => {
    expect(totalsColumns(DAY, 30)).toEqual([...firstWeek, 14, 21])
    expect(totalsColumns(DAY, 3)).toEqual([0, 1, 2])
  })

  // As for today alone by day, which has people and no value yet.
  it('has a first column even without a value', () => {
    expect(totalsColumns(DAY, 0)).toEqual([0])
  })

  it.each([
    [HOUR, 'hours'],
    [DAY, 'days'],
    [WEEK, 'weeks'],
    [MONTH, 'months'],
  ])('goes as far as the line under the form says, by %s', (granularity, unit) => {
    const last = totalsColumns(granularity, 1000).at(-1)
    expect(totalsHint(granularity)).toContain(`, at most ${last} ${unit} after the start.`)
  })
})

// Paper has no scrollbar: a column past the edge of its box is lost, and the last one says most.
describe('roomNeeded', () => {
  const allOf = (px: number, granularity = DAY) => new Map(totalsColumns(granularity, 1000).map(n => [n, px]))
  const printed = (room: number, widths: Map<number, number>, granularity = DAY) => {
    const needed = roomNeeded(granularity, widths)
    return [...widths.keys()].filter(n => (needed.get(n) ?? 0) <= room)
  }

  // What a sheet of A4 upright and one of Letter on its side leave the values.
  it.each([
    [53, [0, 1, 2, 3, 7, 14, 30, 60, 90], [0, 1, 2, 3, 4, 5, 6, 7, 14, 21, 30, 45, 60, 90]],
    [67, [0, 1, 3, 7, 30, 60, 90], [0, 1, 2, 3, 7, 14, 21, 30, 45, 60, 90]],
    [88, [0, 1, 7, 30, 90], [0, 1, 3, 7, 14, 30, 60, 90]],
  ])('fills a sheet with the columns that say most, at %i px each', (px, upright, onItsSide) => {
    expect(printed(506, allOf(px))).toEqual(upright)
    expect(printed(752, allOf(px))).toEqual(onItsSide)
  })

  it('fills a narrow tile with the last value of a shorter table too', () => {
    const month = new Map(totalsColumns(DAY, 30).map(n => [n, 53]))
    expect(printed(312, month)).toEqual([0, 1, 3, 7, 21])
  })

  it('counts each column as wide as it is', () => {
    const widths = new Map([...allOf(40), [0, 100], [90, 80]])
    // 326 px are left beside Start and the last one.
    expect(printed(506, widths)).toEqual([0, 1, 2, 3, 7, 14, 21, 30, 60, 90])
  })

  it.each([
    [HOUR, [0, 1, 6, 24, 48]],
    [DAY, [0, 1, 7, 30, 90]],
    [WEEK, [0, 1, 4, 12, 52]],
    [MONTH, [0, 1, 6, 12, 24]],
  ])('keeps the last column on the narrowest sheet, for granularity %s', (granularity, upright) => {
    expect(printed(506, allOf(88, granularity), granularity)).toEqual(upright)
  })

  it('leaves out the start before the last one, which stays however little room there is', () => {
    expect(printed(106, allOf(53))).toEqual([0, 90])
    expect(printed(105, allOf(53))).toEqual([90])
    expect(printed(0, allOf(53))).toEqual([90])
  })
})

it("leaves the limit out of the line where the unit isn't known", () => {
  expect(totalsHint()).toBe(
    "People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now.",
  )
})

describe('totalsMissing', () => {
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const inGoa = { property: '$region', operator: FilterOperator.EQUALS, value: 'Goa' }
  const signUp = { event: { kind: 'signup' } }
  const purchase = { event: { kind: 'purchase' } }
  const asked = (events: { event: object; aggregation?: AggregationType; aggregationProperty?: string }[]) =>
    totalsMissing(
      create(InsightQuerySpecSchema, { insightType: InsightType.RETENTION, retentionMeasure: PER_PERSON, events }),
    )

  it('waits for both events', () => {
    expect(totalsMissing(undefined)).toBeUndefined()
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

  it('has nothing to say about who came back, or another chart', () => {
    for (const insightType of [InsightType.RETENTION, InsightType.FUNNEL]) {
      expect(totalsMissing(create(InsightQuerySpecSchema, { insightType, events: [signUp] }))).toBeUndefined()
    }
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
