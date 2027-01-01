import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  InsightTypeSchema,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { validator } from '@/network/validator'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { measuredAs, rowMeasure, rowsFor, rowsMeasure, takesSavedEvents, totalsEntries } from './event-rows'

const { TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX, PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } =
  AggregationType
const { TRENDS, FUNNEL, RETENTION, TOP_K, MAP, HOW_OFTEN, USER_FLOW, WEEKDAY_HOUR, NEW_AND_LOST } = InsightType
const { CAME_BACK_ON_OR_AFTER, PER_PERSON, PER_CONVERTED_PERSON, TOTAL: IN_TOTAL, RETURN_ON_SPEND } = RetentionMeasure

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

  // That one is an option of the chart, which has it without a second event too.
  it('leaves who came back then or later out of the rows', () => {
    const later = { aggregation: TOTAL, retentionMeasure: CAME_BACK_ON_OR_AFTER }
    expect(read(measuredAs([row('signup'), added('purchase', SUM, 'amount')], later))).toEqual(['signup', 'purchase'])
    const alone = [row('signup')]
    expect(measuredAs(alone, later)).toBe(alone)
  })

  it('leaves the number of a percentile behind', () => {
    const median = createEntry('purchase', { aggregation: PERCENTILE, aggregationProperty: 'amount', percentile: 50 })
    expect(measuredAs([row('signup'), median], sum)[1].percentile).toBeUndefined()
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

describe('what a row asks of its events', () => {
  const NOTHING = { aggregation: TOTAL, aggregationProperty: '' }
  const amount = { aggregation: SUM, aggregationProperty: 'amount' }

  // The other charts take their events together anyway.
  it('is one line for any event on a trend, unless it was saved with one for each kind', () => {
    expect(rowMeasure(TRENDS, row(''))).toEqual({ ...NOTHING, combineKinds: true })
    expect(rowMeasure(TRENDS, createEntry('', { perKind: true }))).toEqual(NOTHING)
    expect(rowMeasure(TRENDS, row('signup'))).toEqual(NOTHING)
    for (const other of [WEEKDAY_HOUR, HOW_OFTEN, NEW_AND_LOST, RETENTION, FUNNEL]) {
      expect(rowMeasure(other, row(''))).toEqual(NOTHING)
    }
  })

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
    ['a percentile', PERCENTILE, amount],
    ['an average without extremes', TRIMMED_AVG, amount],
    ['the most common value', MODE, amount],
    ['a standard deviation', STDDEV, amount],
    ['the number of different values', DISTINCT, NOTHING],
  ])('is the nearest that a retention adds up, for %s of a trend', (_, aggregation, expected) => {
    expect(rowMeasure(RETENTION, added('purchase', aggregation, 'amount'))).toEqual(expected)
  })

  // The server refuses the number of people of this one, which Trends can leave in the row.
  it('is how often, for the number of people among those who did it', () => {
    const ofDoers = (aggregation: AggregationType) =>
      createEntry('purchase', { aggregation, aggregationProperty: 'amount', retentionMeasure: PER_CONVERTED_PERSON })
    expect(rowMeasure(RETENTION, ofDoers(UNIQUE_USERS))).toEqual(NOTHING)
    expect(rowMeasure(RETENTION, ofDoers(SUM))).toEqual(amount)
    expect(rowMeasure(RETENTION, ofDoers(AVG))).toEqual(amount)
  })

  // The server takes nothing else, and Trends can leave any measure in the row.
  it('is always a sum for a return on ad spend', () => {
    for (const aggregation of [undefined, TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG]) {
      const paid = createEntry('purchase', {
        aggregation,
        aggregationProperty: 'amount',
        retentionMeasure: RETURN_ON_SPEND,
      })
      expect(rowMeasure(RETENTION, paid)).toEqual(amount)
    }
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
  it('keep Any event in Trends and drop it in a funnel', () => {
    const [signUp, purchase] = [row('signup'), row('purchase', SUM, 'amount')]
    const any = row('')
    expect(rowsFor(FUNNEL, [signUp, any])).toEqual([signUp])
    expect(rowsFor(TRENDS, [any, purchase])).toEqual([any, purchase])
  })

  // Most charts can't ask about one, and it is still there on the way back.
  it('keep one that is only a filter', () => {
    const rows = [createEntry('', { filters: [inGoa] })]
    for (const insightType of [
      TRENDS,
      WEEKDAY_HOUR,
      NEW_AND_LOST,
      RETENTION,
      FUNNEL,
      HOW_OFTEN,
      USER_FLOW,
      TOP_K,
      MAP,
    ]) {
      expect(rowsFor(insightType, rows), InsightType[insightType]).toBe(rows)
    }
  })

  it('make room for events with a name, where not all fit', () => {
    const [filtered, another] = [createEntry('', { filters: [inGoa] }), createEntry('', { filters: [inGoa] })]
    const signUp = row('signup')
    expect(rowsFor(TOP_K, [filtered, signUp])).toEqual([signUp])
    expect(rowsFor(TOP_K, [filtered, another])).toEqual([filtered])
    // A funnel has 20 steps at most.
    const steps = Array.from({ length: 19 }, (_, step) => row(`step_${step}`))
    expect(rowsFor(FUNNEL, [filtered, another, signUp, ...steps])).toEqual([signUp, ...steps])
    expect(rowsFor(FUNNEL, [filtered, another, ...steps])).toEqual([filtered, ...steps])
  })

  it('are Any event in Trends, and in New and lost, when there is no other', () => {
    for (const insightType of [TRENDS, WEEKDAY_HOUR, NEW_AND_LOST]) {
      expect(read(rowsFor(insightType, []))).toEqual(['?'])
    }
    expect(read(rowsFor(TRENDS, [row(''), added('')], RETENTION))).toEqual(['?'])
    expect(rowsFor(FUNNEL, [])).toEqual([])
  })

  it('drops unfilled retention totals rows when switching to Trends', () => {
    const filtered = createEntry('', { filters: [inGoa] })
    expect(rowsFor(TRENDS, [filtered, added('')], RETENTION)).toEqual([filtered])
  })

  it('are as many as the chart takes, the first ones', () => {
    const rows = [row('signup'), row('page_view'), row('purchase')]
    expect(read(rowsFor(RETENTION, rows))).toEqual(['signup', 'page_view'])
    expect(read(rowsFor(TOP_K, rows))).toEqual(['signup'])
    expect(rowsFor(TRENDS, rows)).toBe(rows)
  })
})

it.each(InsightTypeSchema.values)(
  'takes a saved event where the server does: $localName',
  ({ number: insightType }) => {
    const spec = create(InsightQuerySpecSchema, { insightType, events: [{ event: { kind: SIGNED_UP_KIND } }] })
    const result = validator.validate(InsightQuerySpecSchema, spec)
    const broken = result.kind === 'invalid' ? result.violations.map(({ ruleId }) => ruleId) : []
    expect(takesSavedEvents(insightType)).toBe(!broken.includes('insight_query_spec.saved_event_only_in_charts'))
  },
)
