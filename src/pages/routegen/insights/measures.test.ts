import { create, isFieldSet } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  EventQuerySchema,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { filterQuerySearch, readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { validator } from '@/network/validator'
import { buildInsightSpec, getInsightEditorDefaults } from '../dashboards/query'
import { aggregations, measureKinds, trendMeasures } from './constants'
import { DEFAULT_MAP } from './map'
import { parseSpecRetention } from './retention-options'
import { DEFAULT_TOP_K } from './top-k'
import { DEFAULT_USER_FLOW_CONFIG } from './user-flow'

const { TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX, PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } =
  AggregationType

it('are categories to our own analytics, each named once and in one order', () => {
  const rows = [
    { aggregation: PERCENTILE, percentile: 99.5 },
    { aggregation: UNIQUE_USERS, percentile: 0 },
    { aggregation: PERCENTILE, percentile: 50 },
    { aggregation: PERCENTILE, percentile: 90 },
  ]
  expect(measureKinds(rows)).toBe('median,other_percentile,unique_users')
  expect(measureKinds([{ aggregation: TRIMMED_AVG, percentile: 0 }])).toBe('trimmed_avg')
})

const specOf = (entries: EventFilterEntry[], insightType = InsightType.TRENDS) =>
  buildInsightSpec({
    insightType,
    entries,
    formulas: [],
    propFilters: [],
    breakdowns: [],
    breakdownStep: undefined,
    userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
    topK: DEFAULT_TOP_K,
    map: DEFAULT_MAP,
    retention: parseSpecRetention(),
    includeCookieless: false,
    includeBots: false,
    includeUsualRange: false,
    breakdownLimit: 0,
    conversionWindow: undefined,
    sameProperties: [],
    includePoints: false,
    savedGroups: undefined,
  })

// What a query asks of its event, as `[measure, property, percentile]`.
const asked = ({ events: [event] }: InsightQuerySpec) => [
  event.aggregation,
  event.aggregationProperty,
  isFieldSet(event, EventQuerySchema.field.percentile) ? event.percentile : undefined,
]

const fromAddress = (entries: EventFilterEntry[]) => {
  const search = filterQuerySearch(new URL(window.location.origin), {
    eventFilters: entries,
    propFilters: [],
    insightType: InsightType.TRENDS,
  })
  const { eventFilters, parseWarning } = readFilterQueryParams(search)
  expect(parseWarning).toBeNull()
  return eventFilters
}

const fromTile = (spec: InsightQuerySpec) =>
  getInsightEditorDefaults(create(DashboardTileSchema, { content: { case: 'insight', value: { spec } } })).eventEntries

describe('the measures of Trends', () => {
  it('are listed in two groups, the median under its own name', () => {
    expect(trendMeasures().map(({ group, label }) => `${group}: ${label}`)).toEqual([
      'Events and people: Total events',
      'Events and people: Unique users',
      'Events and people: Avg per user',
      'Of a property: Sum',
      'Of a property: Average',
      'Of a property: Average without extremes',
      'Of a property: Median',
      'Of a property: Percentile',
      'Of a property: Min',
      'Of a property: Max',
      'Of a property: Most common value',
      'Of a property: Different values',
      'Of a property: Standard deviation',
    ])
  })

  // One the server gains has to be put on the menu, or an address with it would be read as a plain count.
  it('are all that the server has', () => {
    const known = Object.values(AggregationType).filter(value => typeof value === 'number')
    const offered = trendMeasures().map(({ aggregation }) => aggregation)
    expect(new Set([AggregationType.UNSPECIFIED, ...offered])).toEqual(new Set(known))
  })

  it.each([
    ['Total events', [TOTAL, '', undefined]],
    ['Unique users', [UNIQUE_USERS, '', undefined]],
    ['Avg per user', [PER_USER_AVG, '', undefined]],
    ['Sum', [SUM, 'amount', undefined]],
    ['Average', [AVG, 'amount', undefined]],
    ['Average without extremes', [TRIMMED_AVG, 'amount', undefined]],
    ['Median', [PERCENTILE, 'amount', 50]],
    ['Percentile', [PERCENTILE, 'amount', 90]],
    ['Min', [MIN, 'amount', undefined]],
    ['Max', [MAX, 'amount', undefined]],
    ['Most common value', [MODE, 'amount', undefined]],
    ['Different values', [DISTINCT, 'amount', undefined]],
    ['Standard deviation', [STDDEV, 'amount', undefined]],
  ])('ask for %s in terms the server takes, from an address and from a saved tile too', (label, expected) => {
    const measure = trendMeasures().find(one => one.label === label)
    const row = createEntry('purchase', { ...measure, aggregationProperty: 'amount' })
    const spec = specOf([row])
    expect(asked(spec)).toEqual(expected)
    expect(validator.validate(InsightQuerySpecSchema, spec).kind).toBe('valid')
    expect(asked(specOf(fromAddress([row])))).toEqual(expected)
    expect(asked(specOf(fromTile(spec)))).toEqual(expected)
  })
})

describe('the measures of a ranking and a map', () => {
  it('leave out those that only Trends has', () => {
    expect(aggregations().map(({ value }) => value)).toEqual([TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX])
  })
})

describe('a percentile', () => {
  const row = (percentile?: number, aggregation: AggregationType = PERCENTILE) =>
    createEntry('purchase', { aggregation, aggregationProperty: 'amount', percentile })
  const percentileAsked = (entries: EventFilterEntry[]) => asked(specOf(entries))[2]

  it.each([1, 50, 66.7, 99.9])('of %s is kept, in an address and in a saved tile', percentile => {
    expect(percentileAsked([row(percentile)])).toBe(percentile)
    expect(percentileAsked(fromAddress([row(percentile)]))).toBe(percentile)
    expect(percentileAsked(fromTile(specOf([row(percentile)])))).toBe(percentile)
  })

  // As an address can have it. The server refuses each of them.
  it.each([undefined, 0, 0.9, 100, -5, Number.NaN])('of %s is the 90th', percentile => {
    expect(percentileAsked([row(percentile)])).toBe(90)
  })

  it.each(['"95"', 'null', '1e999', '[95]'])('written as %s in an address is the 90th', written => {
    const entry = `{"kind":"purchase","filters":[],"aggregation":8,"aggregationProperty":"amount","percentile":${written}}`
    const { eventFilters } = readFilterQueryParams(`?${new URLSearchParams({ ef: `[${entry}]` })}`)
    expect(percentileAsked(eventFilters)).toBe(90)
  })

  // The server refuses the number beside any other measure.
  it('is left out beside every other measure, and in every other chart', () => {
    for (const { aggregation } of trendMeasures().filter(({ aggregation }) => aggregation !== PERCENTILE)) {
      const left = { ...row(95), aggregation }
      expect(percentileAsked([left])).toBeUndefined()
      expect(percentileAsked(fromAddress([left]))).toBeUndefined()
    }
    for (const insightType of [InsightType.FUNNEL, InsightType.RETENTION]) {
      const spec = specOf([row(95), row(95)], insightType)
      expect(spec.events.map(({ aggregation }) => aggregation)).toEqual([TOTAL, TOTAL])
      expect(spec.events.some(event => isFieldSet(event, EventQuerySchema.field.percentile))).toBe(false)
      expect(validator.validate(InsightQuerySpecSchema, spec).kind).toBe('valid')
    }
  })
})
