import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { createEntry } from '@/hooks/use-event-filters'
import { RETURN_ON_SPEND as RETURN_ON_SPEND_EXAMPLE } from '@/test/retention-answers'
import {
  columnOrder,
  hasSpend,
  hasValues,
  holdsMoney,
  onlyCurrency,
  optionsHint,
  roomNeeded,
  shadeOf,
  shadeTop,
  shareTop,
  startIsReturn,
  totalsColumns,
  totalsFall,
  totalsHint,
  totalsMeasure,
  totalsMissing,
} from './retention-totals'

const { HOUR, DAY, WEEK, MONTH } = Granularity
const { UNSPECIFIED, CAME_BACK, CAME_BACK_ON_OR_AFTER, PER_PERSON, PER_CONVERTED_PERSON } = RetentionMeasure
const { TOTAL: IN_TOTAL, RETURN_ON_SPEND } = RetentionMeasure
const CALENDAR = { rollingDays: false, dayRanges: [] }
const FIRST_WEEK = { firstDay: 0, lastDay: 6 }

describe('totalsMeasure', () => {
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const { RETENTION, TRENDS } = InsightType
  const [signUp, purchase] = [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }]

  it.each<[string, RetentionMeasure | undefined, InsightType, RetentionMeasure, AggregationType[]]>([
    ['who came back, as every retention did before', undefined, RETENTION, UNSPECIFIED, [TOTAL, TOTAL]],
    ['who came back to one event', undefined, RETENTION, UNSPECIFIED, [TOTAL]],
    ['who came back, by name', undefined, RETENTION, CAME_BACK, [TOTAL, TOTAL]],
    ['who came back then or later', undefined, RETENTION, CAME_BACK_ON_OR_AFTER, [TOTAL, TOTAL]],
    // The server refuses it.
    ['a sum that nothing says how to add up', undefined, RETENTION, UNSPECIFIED, [TOTAL, SUM]],
    ['a sum per person', PER_PERSON, RETENTION, PER_PERSON, [TOTAL, SUM]],
    ['a sum per person who did it', PER_CONVERTED_PERSON, RETENTION, PER_CONVERTED_PERSON, [TOTAL, SUM]],
    ['a sum', IN_TOTAL, RETENTION, IN_TOTAL, [TOTAL, SUM]],
    ['how often', PER_PERSON, RETENTION, PER_PERSON, [TOTAL, TOTAL]],
    ['how many people', IN_TOTAL, RETENTION, IN_TOTAL, [TOTAL, UNIQUE_USERS]],
    ['a return on ad spend', RETURN_ON_SPEND, RETENTION, RETURN_ON_SPEND, [TOTAL, SUM]],
    ['a sum over time', undefined, TRENDS, UNSPECIFIED, [TOTAL, SUM]],
  ])('reads %s', (_, expected, insightType, retentionMeasure, aggregations) => {
    const events = aggregations.map((aggregation, i) => ({ ...[signUp, purchase][i], aggregation }))
    expect(totalsMeasure(create(InsightQuerySpecSchema, { insightType, retentionMeasure, events }))).toBe(expected)
  })
})

describe('hasValues', () => {
  const { RETENTION, TRENDS } = InsightType
  const asks = (fields: Exclude<MessageInitShape<typeof InsightQuerySpecSchema>, Message>) =>
    hasValues(create(InsightQuerySpecSchema, { insightType: RETENTION, ...fields }))

  it('is so of every measure but who came back, whose answer has points', () => {
    for (const measure of [CAME_BACK_ON_OR_AFTER, PER_PERSON, PER_CONVERTED_PERSON, IN_TOTAL, RETURN_ON_SPEND]) {
      expect(asks({ retentionMeasure: measure })).toBe(true)
    }
    for (const measure of [UNSPECIFIED, CAME_BACK]) expect(asks({ retentionMeasure: measure })).toBe(false)
  })

  it('is so of who came back too, by 24-hour days or ranges of days', () => {
    expect(asks({ retentionRollingDays: true })).toBe(true)
    expect(asks({ retentionMeasure: CAME_BACK, retentionDayRanges: [FIRST_WEEK] })).toBe(true)
  })

  it('is so of no other chart, nor before there is one', () => {
    expect(asks({ insightType: TRENDS, retentionMeasure: PER_PERSON })).toBe(false)
    expect(asks({ insightType: TRENDS, retentionRollingDays: true, retentionDayRanges: [FIRST_WEEK] })).toBe(false)
    expect(hasValues(undefined)).toBe(false)
  })
})

describe('startIsReturn', () => {
  type Event = Exclude<MessageInitShape<typeof EventFilterSchema>, Message>
  const asks = (...events: Event[]) =>
    startIsReturn(create(InsightQuerySpecSchema, { events: events.map(event => ({ event })) }))
  const where = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })
  const [paid, free, mobile] = [where('plan', 'paid'), where('plan', 'free'), where('$device', 'mobile')]

  it.each<[string, Event[]]>([
    ['one event alone', [{ kind: 'visit' }]],
    ['the same event twice', [{ kind: 'visit' }, { kind: 'visit' }]],
    [
      'a return that leaves a filter out',
      [
        { kind: 'visit', filters: [paid, mobile] },
        { kind: 'visit', filters: [mobile] },
      ],
    ],
    ['a return to any event that passes the same filter', [{ kind: 'visit', filters: [paid] }, { filters: [paid] }]],
  ])('is so of %s', (_, events) => {
    expect(asks(...events)).toBe(true)
  })

  it.each<[string, Event[]]>([
    ['another event', [{ kind: 'signup' }, { kind: 'visit' }]],
    ['a return with a filter of its own', [{ kind: 'visit' }, { kind: 'visit', filters: [paid] }]],
    [
      'a return with one filter of the start and one of its own',
      [
        { kind: 'visit', filters: [paid] },
        { kind: 'visit', filters: [paid, mobile] },
      ],
    ],
    [
      'a return that asks for another value',
      [
        { kind: 'visit', filters: [paid] },
        { kind: 'visit', filters: [free] },
      ],
    ],
    ['a return by name where any event starts', [{ filters: [paid] }, { kind: 'visit', filters: [paid] }]],
  ])('is not so of %s', (_, events) => {
    expect(asks(...events)).toBe(false)
  })

  it('is not so before there is a chart', () => {
    expect(startIsReturn(undefined)).toBe(false)
    expect(asks()).toBe(false)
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
    expect(totalsHint(RetentionJoin.UNSPECIFIED, CALENDAR, granularity)).toContain(
      `, at most ${last} ${unit} after the start.`,
    )
  })
})

// Paper has no scrollbar: a column past the edge of its box is lost, and the last one says most.
describe('roomNeeded', () => {
  const allOf = (px: number, granularity = DAY) => new Map(totalsColumns(granularity, 1000).map(n => [n, px]))
  const printed = (room: number, widths: Map<number, number>, granularity = DAY) => {
    const needed = roomNeeded(columnOrder(granularity), widths)
    return [...widths.keys()].filter(n => (needed.get(n) ?? 0) <= room)
  }

  it('fills a narrow tile with the last value of a shorter table too', () => {
    const month = new Map(totalsColumns(DAY, 30).map(n => [n, 53]))
    expect(printed(312, month)).toEqual([0, 1, 3, 7, 21])
  })

  it.each([
    [HOUR, [0, 1, 6, 24, 48]],
    [DAY, [0, 1, 7, 30, 90]],
    [WEEK, [0, 1, 4, 12, 52]],
    [MONTH, [0, 1, 6, 12, 24]],
  ])('keeps the last column on the narrowest sheet, for granularity %s', (granularity, upright) => {
    expect(printed(506, allOf(88, granularity), granularity)).toEqual(upright)
  })

  // No range says more than another by its number, so they go in the order they have.
  it('keeps the first ranges and the last one', () => {
    const needed = roomNeeded([0, 1, 2, 3], new Map([0, 1, 2, 3].map(n => [n, 100])))
    expect([...needed]).toEqual([
      [0, 200],
      [1, 300],
      [2, 400],
    ])
  })
})

describe('the line under the form', () => {
  const { UNSPECIFIED: NOT_CHOSEN, FIRST_IN_RANGE, FIRST_EVER } = RetentionJoin
  const EVER =
    'People start the first time they ever do the first event. “Ever” goes back as far as Pug has your events, so in your first weeks everybody looks new.'

  it("leaves the limit out where the unit isn't known", () => {
    for (const join of [NOT_CHOSEN, FIRST_IN_RANGE]) {
      expect(totalsHint(join, CALENDAR)).toBe(
        "People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now.",
      )
    }
  })

  it('says how far back "ever" goes', () => {
    expect(totalsHint(FIRST_EVER, CALENDAR, DAY)).toBe(
      `${EVER} The second event counts up to now, at most 90 days after the start.`,
    )
    expect(optionsHint(FIRST_EVER, CALENDAR)).toBe(EVER)
    for (const join of [NOT_CHOSEN, FIRST_IN_RANGE]) expect(optionsHint(join, CALENDAR)).toBeUndefined()
  })

  it('says what a day is once that is 24 hours', () => {
    const rolling = { rollingDays: true, dayRanges: [] }
    const hint = 'A day is 24 hours from the moment somebody starts, so a row gets its first number a day later.'
    expect(optionsHint(NOT_CHOSEN, rolling)).toBe(hint)
    expect(totalsHint(FIRST_EVER, rolling, DAY)).toBe(
      `${EVER} The second event counts up to now, at most 90 days after the start. ${hint}`,
    )
  })

  // A range has an end of its own, which is mostly long before now.
  it('says what a range counts, and not how long the second event does', () => {
    const ranges = { rollingDays: false, dayRanges: [FIRST_WEEK] }
    const hint = 'Each column counts only its own days. Day 0 is the day somebody starts.'
    expect(totalsHint(FIRST_EVER, ranges, DAY)).toBe(`${EVER} ${hint}`)
    expect(optionsHint(FIRST_EVER, ranges)).toBe(`${EVER} ${hint}`)
    expect(optionsHint(NOT_CHOSEN, { ...ranges, rollingDays: true })).toBe(
      'Each column counts only its own days. A day is 24 hours from the moment somebody starts, and day 0 is the first.',
    )
  })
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

  it('waits for the event with the ad spend too, and its amount, once the rest is there', () => {
    const { spec } = RETURN_ON_SPEND_EXAMPLE
    const { event, amountProperty } = spec.retentionSpend
    const [first, second] = spec.events
    const lacks = (more: Exclude<MessageInitShape<typeof InsightQuerySpecSchema>, Message>) =>
      totalsMissing(create(InsightQuerySpecSchema, { ...spec, ...more }))
    expect(lacks({})).toBeUndefined()
    expect(lacks({ retentionSpend: undefined })).toBe('spend')
    expect(lacks({ retentionSpend: { event: {}, amountProperty } })).toBe('spend')
    expect(lacks({ retentionSpend: { event: { filters: [inGoa] }, amountProperty } })).toBeUndefined()
    expect(lacks({ retentionSpend: { event, amountProperty: ' ' } })).toBe('property')
    expect(lacks({ retentionSpend: undefined, events: [first] })).toBe('events')
    expect(lacks({ retentionSpend: undefined, events: [first, { ...second, aggregationProperty: '' }] })).toBe(
      'property',
    )
  })

  it('has nothing to say about who came back, or another chart', () => {
    for (const insightType of [InsightType.RETENTION, InsightType.FUNNEL]) {
      expect(totalsMissing(create(InsightQuerySpecSchema, { insightType, events: [signUp] }))).toBeUndefined()
    }
  })
})

// The server takes less than a hundredth of a cent for nothing, such as what is left of 0.1 + 0.2 - 0.3.
it('has spend from the least that the server counts', () => {
  expect([undefined, 0, 0.1 + 0.2 - 0.3, 0.0001, 0.0002, 30].map(hasSpend)).toEqual([
    false,
    false,
    false,
    false,
    true,
    true,
  ])
})

// A purchase in dollars has a quantity too, and the answer names its currency either way.
describe('holdsMoney', () => {
  it.each([
    'amount',
    'price',
    'discount_amount',
    'total_price',
    'orderTotal',
    'Net Revenue',
    'taxes',
    'CART_VALUE',
    'ad_spend',
  ])('takes %s for money', property => expect(holdsMoney(property)).toBe(true))

  it.each([
    ['price_per_unit', true],
    ['pricePerItem', true],
    ['per_unit_price', true],
    ['items_per_order', false],
  ])('goes by what comes before “per” in %s', (property, expected) => expect(holdsMoney(property)).toBe(expected))

  it.each(['quantity', 'item_count', 'itemCount', 'total_items', 'discount_percent', 'tax_rate'])(
    "doesn't take %s for money",
    property => expect(holdsMoney(property)).toBe(false),
  )

  it.each(['nights', 'time_spent', 'gmv', 'total_weight', 'importe', 'сумма', ''])("can't tell from “%s”", property =>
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

  it('go from 0 to 100', () => {
    expect([0, 1, 2, 3.5, 6.9, 7, 30].map(value => shadeOf(value, 7))).toEqual([0, 14, 29, 50, 99, 100, 100])
    expect([shadeOf(-2, 7), shadeOf(0, 0), shadeOf(-2, 0)]).toEqual([0, 0, 0])
  })
})

describe('the darkest shade of who came back', () => {
  const later = (share: number, people: number) => ({ share, people, atStart: false })
  const atStart = (share: number, people: number) => ({ share, people, atStart: true })

  it('is for the highest share after the start', () => {
    expect(shareTop([atStart(100, 40), later(12, 40), atStart(90, 30), later(20, 30)])).toBe(20)
  })

  it('goes by the start where nobody came back later', () => {
    expect(shareTop([atStart(80, 10), later(0, 10), atStart(60, 5)])).toBe(80)
  })

  it('passes over the highest shares of a twentieth of the people', () => {
    expect(shareTop([later(100, 2), later(67, 3), later(40, 60), later(30, 60)])).toBe(40)
  })

  it('takes a few people in where there are no more', () => {
    expect(shareTop([later(100, 2), later(67, 3), later(25, 4)])).toBe(100)
  })

  it('is for none where nobody came back', () => {
    expect([shareTop([]), shareTop([atStart(0, 10), later(0, 10)])]).toEqual([0, 0])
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

  it('takes a value over more people than the one before for no fall, where they are given', () => {
    expect(totalsFall([[10, 8]], [[1, 2]])).toBe(false)
    expect(totalsFall([[10, 8]], [[2, 2]])).toBe(true)
    expect(totalsFall([[10, 8]], [[2, 1]])).toBe(true)
    expect(
      totalsFall(
        [
          [10, 8],
          [10, 8],
        ],
        [
          [1, 2],
          [2, 1],
        ],
      ),
    ).toBe(true)
  })

  // Three people who paid 0.1 each come to 0.10000000000000002 a person, two of them to 0.1.
  it("doesn't take what adding up leaves over for a fall", () => {
    expect(totalsFall([[(0.1 + 0.1 + 0.1) / 3, (0.1 + 0.1) / 2]])).toBe(false)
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

  it('leaves a filter on the currency that a person has, which says who counts', () => {
    const paidInEuros = { ...single('currency', 'EUR'), source: PropertySource.PROFILE }
    const purchase = createEntry('purchase', { filters: [paidInEuros] })
    expect(onlyCurrency(purchase, 'USD').filters).toEqual([paidInEuros, inDollars])
  })
})
