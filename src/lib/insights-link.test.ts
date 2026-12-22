import { create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { type Annotation, AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  TopKQuery_Dimension,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { buildInsightSpec } from '@/pages/routegen/dashboards/query'
import { insightsSearchFromSpec, noteChartHref } from './insights-link'

const { AND, OR } = LogicalOperator
const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP, SEGMENTATION } = InsightType

type SpecInit = MessageInitShape<typeof InsightQuerySpecSchema>
const spec = (init: SpecInit) => create(InsightQuerySpecSchema, { filterGroupsOperator: AND, ...init })

const is = (property: string, value: string) => ({
  property,
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value,
})
const over = (property: string, value: string) => ({
  property,
  source: PropertySource.CUSTOM,
  operator: FilterOperator.GT,
  value,
})
const filteredBy = (...filters: ReturnType<typeof is>[]) => ({ filterGroups: [{ operator: AND, filters }] })
const groupsOf = (...sizes: number[]) => ({
  filterGroups: sizes.map((size, group) => ({
    operator: AND,
    filters: Array.from({ length: size }, (_, i) => is(`p${group}_${i}`, 'v')),
  })),
})

const WEEK = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-07T23:59:59.999Z') }

const TRENDS_OF_TWO = spec({
  insightType: TRENDS,
  events: [
    {
      event: { kind: 'signup', filters: [is('$country', 'IN')] },
      aggregation: AggregationType.UNIQUE_USERS,
      hidden: true,
    },
    { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
  ],
  formulas: [{ expression: 'B / A', name: 'Per buyer' }],
  ...filteredBy(is('$browser', 'Firefox'), over('amount', '10')),
  breakdowns: [{ property: '$os' }, { property: 'plan' }],
  breakdownLimit: 25,
  includeCookieless: true,
  includeBots: true,
})

const RETURNING = spec({
  insightType: RETENTION,
  events: [
    { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
    { event: { kind: 'purchase', filters: [over('amount', '10')] }, aggregation: AggregationType.TOTAL },
  ],
  ...filteredBy(is('$country', 'IN')),
})

const signupsWith = (filters: number) => ({
  insightType: TRENDS,
  events: [{ event: { kind: 'signup', filters: groupsOf(filters).filterGroups[0].filters } }],
})

const steps = ['signup', 'purchase'].map(kind => ({ event: { kind }, aggregation: AggregationType.TOTAL }))
const STEPS = spec({ insightType: FUNNEL, events: steps })
const rowsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ event: { kind: `event_${i}` }, aggregation: AggregationType.TOTAL }))

const TOP_PAGES = spec({
  insightType: TOP_K,
  topK: {
    dimension: TopKQuery_Dimension.PROPERTY,
    property: '$pathname',
    scope: { kind: 'page_view', filters: [is('$country', 'IN')] },
    metric: AggregationType.UNIQUE_USERS,
    limit: 20,
    omitOthers: true,
  },
  ...filteredBy(is('$browser', 'Firefox')),
})

const BY_COUNTRY = spec({
  insightType: MAP,
  map: {
    scope: { kind: 'purchase', filters: [over('amount', '10')] },
    metric: AggregationType.SUM,
    metricProperty: 'amount',
  },
})

const PATHS = spec({
  insightType: USER_FLOW,
  userFlow: {
    scope: { kind: 'page_view', filters: [is('$country', 'IN')] },
    nodeKind: UserFlowQuery_NodeKind.PROPERTY,
    nodeProperty: '$pathname',
    groupBy: UserFlowQuery_GroupBy.SESSION,
  },
})

// What a query asks for, whether its defaults are written out or left out.
const asks = (of: InsightQuerySpec) =>
  JSON.parse(JSON.stringify(toJson(InsightQuerySpecSchema, of)), (_field, value) => value || undefined)

describe('insightsSearchFromSpec', () => {
  const opened = (search: string) => {
    const { eventFilters, insightType = TRENDS, parseWarning, ...state } = readFilterQueryParams(`?${search}`)
    expect(parseWarning).toBeNull()
    const includeBots = readIncludeBotsParam(`?${search}`)
    return {
      ...state,
      spec: buildInsightSpec({
        ...state,
        insightType,
        validEntries: eventFilters,
        includeBots,
        breakdownLimit: 0,
        conversionWindow: undefined,
        savedGroups: undefined,
      }),
    }
  }

  it.each([
    ['trends', TRENDS_OF_TWO],
    ['retention', RETURNING],
    ['a funnel', STEPS],
    ['top K', TOP_PAGES],
    ['a map', BY_COUNTRY],
    ['a user flow', PATHS],
  ])('has the insights page send the query again, for %s', (_name, of) => {
    const { spec: sent } = opened(insightsSearchFromSpec(of, WEEK, Granularity.DAY))
    expect(asks(sent)).toEqual(asks(of))
  })

  it('has the window and the buckets', () => {
    const { timeRange, granularity } = opened(insightsSearchFromSpec(STEPS, WEEK, Granularity.HOUR))

    expect(timeRange).toEqual(WEEK)
    expect(granularity).toBe(Granularity.HOUR)
  })

  it('has nothing that its kind of chart has no use for', () => {
    const params = (of: typeof STEPS) => [
      ...new URLSearchParams(insightsSearchFromSpec(of, WEEK, Granularity.DAY)).keys(),
    ]

    expect(params(STEPS)).toEqual(['ef', 'it', 'gr', 'tf', 'tt'])
    expect(params(BY_COUNTRY)).toEqual(['ef', 'it', 'mp', 'gr', 'tf', 'tt'])
  })
})

describe('noteChartHref', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-30T12:34:56.789Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const noteOn = (of: SpecInit | undefined, start: string, rest: { end?: string; ongoing?: boolean } = {}) =>
    create(AnnotationSchema, {
      text: 'Launch',
      chartQuery: of,
      startTime: timestampFromDate(new Date(start)),
      endTime: rest.end ? timestampFromDate(new Date(rest.end)) : undefined,
      ongoing: rest.ongoing ?? false,
    })
  const opens = (note: Annotation, timeZone = 'UTC') => {
    const href = noteChartHref(note, timeZone) ?? ''
    expect(href).toMatch(/^\/insights\?/)
    const { timeRange, granularity } = readFilterQueryParams(href.slice('/insights'.length))
    const [from, to] = [timeRange?.from, timeRange?.to].map(at => at?.toISOString())
    return { from, to, granularity: granularity && Granularity[granularity] }
  }

  it('is the chart of its query', () => {
    const note = noteOn(TRENDS_OF_TWO, '2026-05-02T09:00:00Z')

    const { eventFilters, insightType } = readFilterQueryParams(noteChartHref(note, 'UTC')?.slice('/insights'.length))
    expect(insightType).toBe(TRENDS)
    expect(eventFilters.map(({ kind }) => kind)).toEqual(['signup', 'purchase'])
  })

  it('opens the days around a point, three on either side', () => {
    expect(opens(noteOn(STEPS, '2026-05-05T09:30:00Z'))).toEqual({
      from: '2026-05-02T00:00:00.000Z',
      to: '2026-05-08T23:59:59.999Z',
      granularity: 'DAY',
    })
  })

  it("has the days of the project's zone", () => {
    expect(opens(noteOn(STEPS, '2026-05-05T20:00:00Z'), 'Asia/Kolkata')).toEqual({
      from: '2026-05-02T18:30:00.000Z',
      to: '2026-05-09T18:29:59.999Z',
      granularity: 'DAY',
    })
  })

  it.each([
    [
      'three hours around one of minutes',
      { start: '2026-05-05T09:10:00Z', end: '2026-05-05T09:30:00Z' },
      { from: '2026-05-05T06:00:00.000Z', to: '2026-05-05T12:59:59.999Z', granularity: 'HOUR' },
    ],
    [
      'three days around one of a week, whose end is the midnight after it',
      { start: '2026-05-10T00:00:00Z', end: '2026-05-17T00:00:00Z' },
      { from: '2026-05-07T00:00:00.000Z', to: '2026-05-19T23:59:59.999Z', granularity: 'DAY' },
    ],
    [
      'a tenth of its length around a longer one',
      { start: '2026-03-01T00:00:00Z', end: '2026-04-30T00:00:00Z' },
      { from: '2026-02-23T00:00:00.000Z', to: '2026-05-05T23:59:59.999Z', granularity: 'DAY' },
    ],
    [
      'three weeks around one that is too long for days with some around it',
      { start: '2026-02-05T00:00:00Z', end: '2026-04-26T00:00:00Z' },
      { from: '2026-01-11T00:00:00.000Z', to: '2026-05-16T23:59:59.999Z', granularity: 'WEEK' },
    ],
  ])('opens a range with %s', (_name, { start, end }, window) => {
    expect(opens(noteOn(STEPS, start, { end }))).toEqual(window)
  })

  // The date picker offers no day to come either.
  it('ends with the day that has begun', () => {
    expect(opens(noteOn(STEPS, '2026-06-29T09:30:00Z'))).toMatchObject({
      from: '2026-06-26T00:00:00.000Z',
      to: '2026-06-30T23:59:59.999Z',
    })
  })

  it('opens an ongoing one up to now', () => {
    expect(opens(noteOn(STEPS, '2026-06-10T00:00:00Z', { ongoing: true }))).toEqual({
      from: '2026-06-07T00:00:00.000Z',
      to: '2026-06-30T23:59:59.999Z',
      granularity: 'DAY',
    })
  })

  it('has months around one that has run for years, three before it', () => {
    expect(opens(noteOn(STEPS, '2024-06-28T00:00:00Z', { ongoing: true }))).toEqual({
      from: '2024-03-01T00:00:00.000Z',
      to: '2026-06-30T23:59:59.999Z',
      granularity: 'MONTH',
    })
  })

  it('has the day of one that is still to come', () => {
    expect(opens(noteOn(STEPS, '2026-07-20T09:30:00Z'))).toMatchObject({
      from: '2026-07-17T00:00:00.000Z',
      to: '2026-07-20T23:59:59.999Z',
    })
    expect(opens(noteOn(STEPS, '2026-07-20T09:30:00Z', { ongoing: true }))).toMatchObject({
      from: '2026-07-17T00:00:00.000Z',
      to: '2026-07-20T23:59:59.999Z',
    })
  })

  // The server refuses a longer window.
  it('opens the last ten years of one that has run for longer', () => {
    const { from, to, granularity } = opens(noteOn(STEPS, '2010-01-01T00:00:00Z', { ongoing: true }))

    expect([from, to, granularity]).toEqual(['2016-06-30T23:59:59.999Z', '2026-06-30T23:59:59.999Z', 'MONTH'])
  })

  it('is missing for a note without a chart', () => {
    expect(noteChartHref(noteOn(undefined, '2026-05-02T09:00:00Z'), 'UTC')).toBeUndefined()
  })

  // It has no controls for these, and would draw other numbers.
  it.each<[string, SpecInit]>([
    [
      'a session metric',
      { insightType: TRENDS, session: { metric: SessionMetric.BOUNCE_RATE, scope: { kind: 'page_view' } } },
    ],
    ['every event', { insightType: TRENDS, events: [{ event: { kind: '' } }] }],
    ['an event nobody named', { insightType: TRENDS, events: [{}] }],
    ['no event at all', { insightType: TRENDS }],
    ['one number', { insightType: SEGMENTATION, events: [{ event: { kind: 'signup' } }] }],
    [
      'a funnel with a time limit of its own',
      { insightType: FUNNEL, events: steps, conversionWindow: { seconds: 3600n } },
    ],
    [
      'either of two filters',
      {
        insightType: TRENDS,
        events: [{ event: { kind: 'signup' } }],
        filterGroups: [{ operator: OR, filters: [is('$country', 'IN'), is('$country', 'NP')] }],
      },
    ],
    [
      'either of two groups of filters',
      {
        insightType: TRENDS,
        events: [{ event: { kind: 'signup' } }],
        filterGroups: [{ filters: [is('$country', 'IN')] }, { filters: [is('$browser', 'Firefox')] }],
        filterGroupsOperator: OR,
      },
    ],
    [
      'fewer split values than it keeps',
      {
        insightType: TRENDS,
        events: [{ event: { kind: 'signup' } }],
        breakdowns: [{ property: '$os' }],
        breakdownLimit: 4,
      },
    ],
    [
      "the server's own count of split values",
      { insightType: TRENDS, events: [{ event: { kind: 'signup' } }], breakdowns: [{ property: '$os' }] },
    ],
    // It keeps the first ones and drops the rest.
    ['more events than a chart takes', { insightType: TRENDS, events: rowsOf(51) }],
    ['more steps than a funnel takes', { insightType: FUNNEL, events: rowsOf(21) }],
    ['more events than a retention takes', { insightType: RETENTION, events: rowsOf(3) }],
    // It writes them as one group, where a tile's own and its board's are two.
    ['more filters than one group takes', { insightType: TRENDS, events: rowsOf(1), ...groupsOf(30, 21) }],
    // Over a limit itself, it runs nowhere.
    ['more filters than an event takes', signupsWith(51)],
    [
      'a longer value than a filter takes',
      { insightType: TRENDS, events: rowsOf(1), ...filteredBy(is('$browser', 'x'.repeat(1025))) },
    ],
  ])('is missing for a chart the insights page cannot draw: %s', (_name, of) => {
    expect(noteChartHref(noteOn(of, '2026-05-02T09:00:00Z'), 'UTC')).toBeUndefined()
  })

  it.each<[string, SpecInit]>([
    ['as many events as a chart takes', { insightType: TRENDS, events: rowsOf(50) }],
    ['as many steps as a funnel takes', { insightType: FUNNEL, events: rowsOf(20) }],
    ['as many filters as one group takes', { insightType: TRENDS, events: rowsOf(1), ...groupsOf(30, 20) }],
    ['as many filters as an event takes', signupsWith(50)],
  ])('takes a chart at its limit: %s', (_name, of) => {
    expect(noteChartHref(noteOn(of, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })

  it('takes splits that keep as many values as it does', () => {
    const of = { insightType: TRENDS, events: [{ event: { kind: 'signup' } }], breakdowns: [{ property: '$os' }] }

    expect(noteChartHref(noteOn({ ...of, breakdownLimit: 25 }, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })

  it('takes an OR that joins nothing', () => {
    const one = { operator: OR, filters: [is('$country', 'IN')] }
    const of = { insightType: TRENDS, events: [{ event: { kind: 'signup' } }], filterGroups: [one, { operator: OR }] }

    expect(noteChartHref(noteOn({ ...of, filterGroupsOperator: OR }, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })
})
