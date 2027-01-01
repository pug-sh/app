import { clone, create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema, FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  SessionMetric,
  TopKQuery_Dimension,
  UserFlowNode_Role,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfileListEventAggregation } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { eventConditionRequest } from '@/pages/routegen/profiles/_event'
import { plainEvent } from '@/test/goal-events'
import { asks, opened } from '@/test/insights-address'
import { appReleaseNote, siteReleaseNote } from '@/test/pug-notes'
import {
  DAY_RANGES,
  FIRST_TIME_EVER,
  ON_OR_AFTER,
  PER_PAYING_PERSON,
  RETURN_BY_CAMPAIGN,
  RETURN_ON_SPEND,
  ROLLING_DAYS,
} from '@/test/retention-answers'
import {
  OLD_TRIAL,
  OLD_TRIAL_KIND,
  READ,
  READ_BY_AI,
  READ_BY_AI_KIND,
  READ_KIND,
  SIGNED_UP,
  SIGNED_UP_KIND,
  TRACKED,
  TRACKED_KIND,
} from '@/test/saved-events'
import {
  type ChartPart,
  chartEvent,
  chartHref,
  insightsSearchFromSpec,
  insteadLink,
  noteChartHref,
  noteLinks,
  partLinks,
  tileLinks,
  withWeekBefore,
} from './insights-link'
import { QUERY_LIMITS } from './query-limits'

const { AND, OR } = LogicalOperator
const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP, SEGMENTATION, HOW_OFTEN, WEEKDAY_HOUR, NEW_AND_LOST } =
  InsightType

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
// On the page that a visit began on.
const began = (property: string, value: string) => ({
  ...is(property, value),
  source: PropertySource.SESSION_ENTRY,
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

// As one line, or by a line for each kind.
const anyEventInIndia = (combineKinds: boolean) =>
  spec({
    insightType: TRENDS,
    events: [{ event: { filters: [is('$country', 'IN')] }, aggregation: AggregationType.TOTAL, combineKinds }],
  })

const RETURNING = spec({
  insightType: RETENTION,
  events: [
    { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
    { event: { kind: 'purchase', filters: [over('amount', '10')] }, aggregation: AggregationType.TOTAL },
  ],
  ...filteredBy(is('$country', 'IN')),
})

const { PER_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure

const SPENT = spec({
  insightType: RETENTION,
  retentionMeasure: PER_PERSON,
  events: [
    { event: { kind: 'signup', filters: [is('$country', 'IN')] }, aggregation: AggregationType.TOTAL },
    {
      event: { kind: 'purchase', filters: [over('amount', '10')] },
      aggregation: AggregationType.SUM,
      aggregationProperty: 'amount',
    },
  ],
  ...filteredBy(is('$browser', 'Firefox')),
  breakdowns: [{ property: 'plan' }],
  breakdownLimit: 25,
})

const addedUp = (aggregation: AggregationType, retentionMeasure = PER_PERSON) =>
  spec({
    insightType: RETENTION,
    retentionMeasure,
    events: [
      { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
      { event: { kind: 'purchase' }, aggregation },
    ],
  })

// From somebody's first purchase on, so it names one event only.
const SPENT_SINCE_FIRST = spec({
  insightType: RETENTION,
  retentionMeasure: PER_PERSON,
  events: [
    { event: { kind: 'purchase' }, aggregation: AggregationType.TOTAL },
    { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
  ],
})

// With a filter that only the spend has, and a name of its own for the campaign.
const RETURN = spec({
  ...RETURN_BY_CAMPAIGN.spec,
  breakdownLimit: 25,
  retentionJoin: RetentionJoin.FIRST_EVER,
  retentionSpend: {
    event: { kind: 'ad_spend', filters: [is('source', 'google')] },
    amountProperty: 'amount',
    breakdownProperties: ['campaign_name'],
  },
})

// An assistant can save an event that is only filters.
const RETURN_BY_FILTERS = {
  ...RETURN_ON_SPEND.spec,
  events: [
    { event: { filters: [is('$country', 'IN')] }, aggregation: AggregationType.TOTAL },
    { event: { filters: [over('amount', '10')] }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
  ],
  retentionSpend: { event: { filters: [is('ad', 'yes')] }, amountProperty: 'cost' },
}

const signupsWith = (filters: number) => ({
  insightType: TRENDS,
  events: [{ event: { kind: 'signup', filters: groupsOf(filters).filterGroups[0].filters } }],
})

const steps = ['signup', 'purchase'].map(kind => ({ event: { kind }, aggregation: AggregationType.TOTAL }))
const STEPS = spec({ insightType: FUNNEL, events: steps })
const TIMES_EACH = spec({ insightType: HOW_OFTEN, events: steps.slice(1) })
const PAID_BY_EACH = spec({
  insightType: HOW_OFTEN,
  events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
  ...filteredBy(is('$country', 'IN')),
})
const HOURS_OF_WEEK = spec({
  insightType: WEEKDAY_HOUR,
  events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }],
  includeCookieless: true,
})
const WHO_LEFT = spec({
  insightType: NEW_AND_LOST,
  events: steps.slice(1),
  ...filteredBy(is('$country', 'IN')),
})
const WHO_LEFT_ON_IOS = spec({
  insightType: NEW_AND_LOST,
  events: [{ event: { filters: [is('$os', 'iOS')] }, aggregation: AggregationType.TOTAL }],
})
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

// The events, with a filter each, and everything else that a flow between two can say.
const INSTEAD = spec({
  insightType: USER_FLOW,
  userFlow: {
    after: { kind: 'signup', filters: [is('$country', 'IN')] },
    before: { kind: 'purchase', filters: [over('amount', '10')] },
    within: { seconds: 604_800n },
    leaveOut: ['app_open', 'scroll'],
    didNotArrive: true,
    nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
    maxHops: 8,
  },
  ...filteredBy(is('$browser', 'Firefox')),
})

const FOUR_STEPS = spec({
  insightType: USER_FLOW,
  userFlow: {
    nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
    groupBy: UserFlowQuery_GroupBy.SESSION,
    maxHops: 3,
  },
})

describe('insightsSearchFromSpec', () => {
  it.each([
    ['trends', TRENDS_OF_TWO],
    ['one line of any event', anyEventInIndia(true)],
    ['any event by kind', anyEventInIndia(false)],
    ['retention', RETURNING],
    ['a sum per person', SPENT],
    ['times per person', addedUp(AggregationType.TOTAL)],
    ['a share of people so far', addedUp(AggregationType.UNIQUE_USERS)],
    ['a number of people', addedUp(AggregationType.UNIQUE_USERS, IN_TOTAL)],
    ['a sum per person who did it', spec(PER_PAYING_PERSON.spec)],
    ['who came back then or later', spec(ON_OR_AFTER.spec)],
    [
      'who came back to one event then or later',
      spec({ ...ON_OR_AFTER.spec, events: ON_OR_AFTER.spec.events.slice(1) }),
    ],
    ['people who did it for the first time ever', spec(FIRST_TIME_EVER.spec)],
    ['24-hour days', spec(ROLLING_DAYS.spec)],
    ['ranges of days', spec(DAY_RANGES.spec)],
    ['a return on ad spend', RETURN],
    ['a return without a breakdown', spec(RETURN_ON_SPEND.spec)],
    ['a return whose events are filters alone', spec(RETURN_BY_FILTERS)],
    ['a funnel', STEPS],
    ['top K', TOP_PAGES],
    ['a map', BY_COUNTRY],
    ['a user flow', PATHS],
    ['a user flow of four steps', FOUR_STEPS],
    ['what people did instead of a purchase', INSTEAD],
    ['how often', TIMES_EACH],
    ['what each person paid', PAID_BY_EACH],
    ['the hours of a week', HOURS_OF_WEEK],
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

  it('opens a Trends chart of Any event with its event filters', () => {
    const filters = [is('$country', 'IN')]
    const note = noteOn({ insightType: TRENDS, events: [{ event: { filters } }] }, '2026-05-02T09:00:00Z')
    const href = noteChartHref(note, 'UTC') ?? ''
    expect(href).toMatch(/^\/insights\?/)
    const chart = opened(href.split('?')[1]).spec
    expect(chart.events[0].event).toMatchObject({ kind: '', filters })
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
      'the pages that sessions began on',
      {
        insightType: TRENDS,
        session: { metric: SessionMetric.ENTRY, scope: { kind: 'page_view' } },
        breakdowns: [{ property: '$pathname' }],
        breakdownLimit: 25,
      },
    ],
    ['an event nobody named', { insightType: TRENDS, events: [{}] }],
    ['no event at all', { insightType: TRENDS }],
    ['one number', { insightType: SEGMENTATION, events: [{ event: { kind: 'signup' } }] }],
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
    ['a flow of fewer events at each step', { insightType: USER_FLOW, userFlow: { maxNodes: 10 } }],
    ['a flow of fewer links', { insightType: USER_FLOW, userFlow: { maxLinks: 50 } }],
    // It keeps the first ones and drops the rest.
    ['more events than a chart takes', { insightType: TRENDS, events: rowsOf(51) }],
    ['more steps than a funnel takes', { insightType: FUNNEL, events: rowsOf(21) }],
    ['more events than a retention takes', { insightType: RETENTION, events: rowsOf(3) }],
    ['a retention without an event', { insightType: RETENTION }],
    ['a sum after every event', { ...RETURN_BY_FILTERS, events: [{}, ...rowsOf(1)] }],
    ['the spend of every event', { ...RETURN_BY_FILTERS, retentionSpend: { event: {}, amountProperty: 'cost' } }],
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
    ['as many steps as a user flow takes', { insightType: USER_FLOW, userFlow: { maxHops: 10 } }],
  ])('takes a chart at its limit: %s', (_name, of) => {
    expect(noteChartHref(noteOn(of, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })

  it('takes a retention whose events are filters alone, its spend too', () => {
    expect(noteChartHref(noteOn(RETURN_BY_FILTERS, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })

  it.each([
    ['as many as the chart names', 4, 4],
    ['as many as the server does where the chart names none', 0, 10],
    ['as many as Insights does itself', 25, 25],
  ])('keeps the values of a split: %s', (_name, breakdownLimit, kept) => {
    const of = { insightType: TRENDS, events: [{ event: { kind: 'signup' } }], breakdowns: [{ property: '$os' }] }

    const href = noteChartHref(noteOn({ ...of, breakdownLimit }, '2026-05-02T09:00:00Z'), 'UTC') ?? ''
    expect(opened(href.replace('/insights?', '')).spec.breakdownLimit).toBe(kept)
  })

  it('takes an OR that joins nothing', () => {
    const one = { operator: OR, filters: [is('$country', 'IN')] }
    const of = { insightType: TRENDS, events: [{ event: { kind: 'signup' } }], filterGroups: [one, { operator: OR }] }

    expect(noteChartHref(noteOn({ ...of, filterGroupsOperator: OR }, '2026-05-02T09:00:00Z'), 'UTC')).toBeTruthy()
  })
})

describe('tileLinks', () => {
  const WINDOW = { range: WEEK, granularity: Granularity.DAY, timeZone: 'UTC' }
  const trendsOf = (...events: NonNullable<SpecInit['events']>) => spec({ insightType: TRENDS, events })
  // Counts events by a filter, and names none. Built anew for each test: create() returns a spread message as it is.
  const anyEvent = (chart = filteredBy(is('$browser', 'Firefox'))) =>
    spec({
      insightType: TOP_K,
      topK: {
        dimension: TopKQuery_Dimension.EVENT_KIND,
        scope: { filters: [is('$country', 'IN')] },
        metric: AggregationType.TOTAL,
        limit: 10,
      },
      ...chart,
    })
  const searchOf = (href: string | undefined) => {
    expect(href).toBeDefined()
    return href?.slice(href.indexOf('?')) ?? ''
  }
  const propertiesOf = (filters: readonly { property: string }[]) => filters.map(({ property }) => property)

  describe('See events', () => {
    const listed = (of: InsightQuerySpec, window = WINDOW) => {
      const { events } = tileLinks(of, window)
      expect(events?.href).toMatch(/^\/events\?/)
      const { eventFilters, propFilters, timeRange, parseWarning } = readFilterQueryParams(searchOf(events?.href))
      expect(parseWarning).toBeNull()
      return {
        events: eventFilters.map(({ kind, filters }) => [kind, ...propertiesOf(filters)]),
        filters: propertiesOf(propFilters),
        range: timeRange,
      }
    }

    it.each<[string, InsightQuerySpec, string[][], string[]]>([
      [
        "a chart's events, one that only a formula uses too",
        TRENDS_OF_TWO,
        [['signup', '$country'], ['purchase']],
        ['$browser', 'amount'],
      ],
      // Adding a formula hides every row.
      [
        "a chart's events, without one that is hidden and that no formula reads",
        spec({
          insightType: TRENDS,
          events: ['signup', 'purchase', 'refund'].map(kind => ({ event: { kind }, hidden: true })),
          formulas: [{ expression: 'B / A' }],
        }),
        [['signup'], ['purchase']],
        [],
      ],
      ["a funnel's steps", STEPS, [['signup'], ['purchase']], []],
      // A chart's filters are about the first of a flow's events alone.
      [
        'the events that a flow is between',
        INSTEAD,
        [
          ['signup', '$country', '$browser'],
          ['purchase', 'amount'],
        ],
        [],
      ],
      [
        'any event that a flow leads to, by its filters',
        spec({
          insightType: USER_FLOW,
          userFlow: { before: { filters: [is('$country', 'IN')] }, scope: { kind: 'page_view' } },
          ...filteredBy(is('$browser', 'Firefox')),
        }),
        [],
        ['$browser', '$country'],
      ],
      // No event of the list can ask for its visit, and the list asks it of every event.
      [
        'the event that a flow starts at, in some visits',
        spec({
          insightType: USER_FLOW,
          userFlow: { after: { kind: 'signup', filters: [is('$country', 'IN')] } },
          ...filteredBy(is('$browser', 'Firefox'), began('$pathname', '/search')),
        }),
        [['signup', '$country', '$browser']],
        ['$pathname'],
      ],
      ['the one event a map counts', BY_COUNTRY, [['purchase', 'amount']], []],
      ['every event, by its filters, where none is named', anyEvent(), [], ['$browser', '$country']],
      [
        'the page views of its sessions',
        spec({
          insightType: TRENDS,
          session: { metric: SessionMetric.BOUNCE_RATE, scope: { kind: 'page_view', filters: [is('$country', 'IN')] } },
        }),
        [['page_view', '$country']],
        [],
      ],
    ])('lists %s', (_, of, events, filters) => {
      expect(listed(of)).toEqual({ events, filters, range: WEEK })
    })

    // Only the first one has to be in such a visit.
    it('lists none of a flow between two events where the first is in some visits', () => {
      const flow = clone(InsightQuerySpecSchema, INSTEAD)
      flow.filterGroups = spec(filteredBy(began('$pathname', '/search'))).filterGroups
      expect(tileLinks(INSTEAD, WINDOW).events).toBeDefined()
      expect(tileLinks(flow, WINDOW).events).toBeUndefined()
    })

    it('lists an event measured twice once', () => {
      const event = { kind: 'signup' }
      const twice = trendsOf(
        { event, aggregation: AggregationType.TOTAL },
        { event, aggregation: AggregationType.UNIQUE_USERS },
      )
      expect(listed(twice).events).toEqual([['signup']])
    })

    it("starts where the tile's first bucket does, in the project's zone", () => {
      const range = { ...WEEK, from: new Date('2026-05-01T10:00:00Z') }
      expect(listed(STEPS, { ...WINDOW, range, timeZone: 'Asia/Kolkata' }).range).toEqual({
        from: new Date('2026-04-30T18:30:00Z'),
        to: WEEK.to,
      })
    })

    it('keeps a name and a value that an address has to escape', () => {
      const value = '/R&D #1 "é"?a=b+c'
      const { events } = tileLinks(
        trendsOf({ event: { kind: 'sign_up.v2', filters: [is('$pathname', value)] } }),
        WINDOW,
      )
      expect(readFilterQueryParams(searchOf(events?.href)).eventFilters[0]).toMatchObject({
        kind: 'sign_up.v2',
        filters: [{ value }],
      })
    })

    it.each<[string, InsightQuerySpec]>([
      [
        'filters joined by "or"',
        spec({
          insightType: TRENDS,
          events: steps,
          filterGroups: [{ operator: OR, filters: [is('a', '1'), is('b', '2')] }],
        }),
      ],
      ['any event beside a named one', trendsOf(steps[0], { event: { filters: [is('$country', 'IN')] } })],
      [
        'more events than Events takes',
        spec({ insightType: TRENDS, events: rowsOf((QUERY_LIMITS.explorerEvents ?? 0) + 1) }),
      ],
      [
        'more filters than Events takes',
        spec({ insightType: TRENDS, events: steps, ...groupsOf((QUERY_LIMITS.explorerFilters ?? 0) + 1) }),
      ],
      ['more filters than an event takes', spec(signupsWith(51))],
      ['a tile that asks for nothing', spec({ insightType: TRENDS })],
    ])('is missing for %s', (_, of) => {
      expect(tileLinks(of, WINDOW).events).toBeUndefined()
    })

    it.each<[string, InsightQuerySpec]>([
      ['events', spec({ insightType: TRENDS, events: rowsOf(QUERY_LIMITS.explorerEvents ?? 0) })],
      ['filters', spec({ insightType: TRENDS, events: steps, ...groupsOf(QUERY_LIMITS.explorerFilters ?? 0) })],
    ])('takes as many %s as Events does', (_, of) => {
      expect(tileLinks(of, WINDOW).events).toBeDefined()
    })

    it.each<[string, InsightQuerySpec, boolean | undefined]>([
      ['a tile without bots', trendsOf(steps[0]), false],
      ['a tile with bots', spec({ insightType: TRENDS, events: steps, includeBots: true }), true],
      [
        'page views split by crawler',
        spec({ insightType: TRENDS, events: steps, breakdowns: [{ property: '$bot_reason' }] }),
        true,
      ],
      [
        'crawler requests, where Events includes them itself',
        trendsOf({ event: { kind: 'crawler_request' } }),
        undefined,
      ],
      [
        "one crawler's page views, where Events includes them itself",
        spec({ insightType: TRENDS, events: steps, ...filteredBy(is('$bot_reason', 'GPTBot')) }),
        undefined,
      ],
    ])('says what the bots switch should be for %s', (_, of, includeBots) => {
      const { events } = tileLinks(of, WINDOW)
      expect(events?.includeBots).toBe(includeBots)
      expect(readIncludeBotsParam(searchOf(events?.href))).toBe(includeBots === true)
    })
  })

  describe('See people', () => {
    const { SUM, AVG, MIN, MAX, TOTAL, UNIQUE_USERS, PER_USER_AVG, PERCENTILE, DISTINCT } = AggregationType
    const By = ProfileListEventAggregation
    const purchases = { kind: 'purchase', filters: [is('$country', 'IN')] }
    // What the Profiles page asks the server for at the link's address.
    const listed = (of: InsightQuerySpec, window = WINDOW) => {
      const { people } = tileLinks(of, window)
      expect(people?.href).toMatch(/^\/profiles\?/)
      const { eventFilters, propFilters, profileSort, timeRange, parseWarning } = readFilterQueryParams(
        searchOf(people?.href),
        { anyEvent: true },
      )
      expect({ propFilters, profileSort, parseWarning }).toEqual({
        propFilters: [],
        profileSort: undefined,
        parseWarning: null,
      })
      expect(eventFilters).toHaveLength(1)
      const { event, measure } = eventConditionRequest(eventFilters[0], timeRange ?? WEEK)
      return { event: event.kind, filters: propertiesOf(event.filters), measure, range: timeRange }
    }

    it.each<[string, AggregationType, string, ProfileListEventAggregation?]>([
      ['a total', TOTAL, ''],
      ['unique users', UNIQUE_USERS, ''],
      ['an average per user', PER_USER_AVG, ''],
      ['a sum still missing its property', SUM, ''],
      ['a sum', SUM, 'amount', By.SUM],
      ['an average', AVG, 'amount', By.AVG],
      ['a minimum', MIN, 'amount', By.MIN],
      ['a maximum', MAX, 'amount', By.MAX],
    ])('lists who did the event behind %s', (_, aggregation, aggregationProperty, by) => {
      const of = spec({
        insightType: TRENDS,
        events: [{ event: purchases, aggregation, aggregationProperty }],
        ...filteredBy(is('$browser', 'Firefox')),
      })
      expect(listed(of)).toEqual({
        event: 'purchase',
        filters: ['$country', '$browser'],
        measure: by && { aggregation: by, property: 'amount' },
        range: WEEK,
      })
    })

    it('has the measure of the row that a formula reads, not of one it leaves hidden', () => {
      const signup = { event: { kind: 'signup' }, aggregation: TOTAL, hidden: true }
      const amounts = { event: purchases, aggregation: SUM, aggregationProperty: 'amount', hidden: true }
      const chart = spec({ insightType: TRENDS, events: [signup, amounts], formulas: [{ expression: 'B / 100' }] })
      expect(listed(chart)).toMatchObject({
        event: 'purchase',
        measure: { aggregation: By.SUM, property: 'amount' },
      })
    })

    // Profiles can't give each person one, so it lists how often. The way back to the chart still has it.
    it.each([
      ['a median', { aggregation: PERCENTILE, percentile: 50 }],
      ['a percentile', { aggregation: PERCENTILE, percentile: 99.5 }],
      ['different values', { aggregation: DISTINCT }],
    ])('carries %s along, which no person has a number by', (_, measure) => {
      const event = { event: purchases, ...measure, aggregationProperty: 'amount' }
      const of = spec({ insightType: TRENDS, events: [event, event] })
      expect(listed(of)).toMatchObject({ event: 'purchase', measure: undefined })
      const { eventFilters } = readFilterQueryParams(searchOf(tileLinks(of, WINDOW).people?.href))
      expect(eventFilters).toMatchObject([{ ...measure, aggregationProperty: 'amount' }])
    })

    it('carries neither of two percentiles', () => {
      const percentile = (percentile: number) => ({
        event: purchases,
        aggregation: PERCENTILE,
        aggregationProperty: 'amount',
        percentile,
      })
      const of = spec({ insightType: TRENDS, events: [percentile(50), percentile(90)] })
      const { eventFilters } = readFilterQueryParams(searchOf(tileLinks(of, WINDOW).people?.href))
      expect(eventFilters.map(({ aggregation = TOTAL }) => aggregation)).toEqual([TOTAL])
    })

    const sumOfAmount = { aggregation: By.SUM, property: 'amount' }

    it.each<[string, [AggregationType, string?][], typeof sumOfAmount | undefined]>([
      ['how often, for an amount and a count', [[SUM, 'amount'], [TOTAL]], undefined],
      [
        'how often, for two amounts',
        [
          [SUM, 'amount'],
          [SUM, 'tax'],
        ],
        undefined,
      ],
      ['the amount, beside the number of people', [[SUM, 'amount'], [UNIQUE_USERS]], sumOfAmount],
      [
        'the amount that both rows have',
        [
          [SUM, 'amount'],
          [SUM, 'amount'],
        ],
        sumOfAmount,
      ],
    ])('has %s, in a formula or side by side, whichever is first', (_, measures, measure) => {
      const rows = measures.map(([aggregation, aggregationProperty]) => ({
        event: purchases,
        aggregation,
        aggregationProperty,
      }))
      for (const events of [rows, rows.toReversed()]) {
        const sideBySide = spec({ insightType: TRENDS, events })
        const hidden = events.map(row => ({ ...row, hidden: true }))
        const formula = spec({ insightType: TRENDS, events: hidden, formulas: [{ expression: 'A / B' }] })
        for (const tile of [sideBySide, formula]) expect(listed(tile)).toMatchObject({ event: 'purchase', measure })
      }
    })

    it("has a map's own measure, or a ranking's", () => {
      expect(listed(BY_COUNTRY)).toMatchObject({
        event: 'purchase',
        filters: ['amount'],
        measure: { aggregation: By.SUM, property: 'amount' },
      })
      expect(listed(TOP_PAGES)).toMatchObject({ event: 'page_view', filters: ['$country', '$browser'] })
      expect(listed(TOP_PAGES).measure).toBeUndefined()
    })

    it('counts how often, where the tile counts sessions', () => {
      const session = { metric: SessionMetric.BOUNCE_RATE, scope: { kind: 'page_view' } }
      expect(listed(spec({ insightType: TRENDS, session }))).toEqual({
        event: 'page_view',
        filters: [],
        measure: undefined,
        range: WEEK,
      })
    })

    it('asks for any event, where the tile names none', () => {
      expect(listed(anyEvent())).toMatchObject({ event: '', filters: ['$country', '$browser'] })
    })

    it("keeps a trait's filter on the event", () => {
      const notPro = {
        property: 'plan',
        source: PropertySource.PROFILE,
        operator: FilterOperator.NOT_EQUALS,
        value: 'pro',
      }
      expect(listed(spec({ insightType: TRENDS, events: [steps[0]], ...filteredBy(notPro) })).filters).toEqual(['plan'])
    })

    // The server takes no filter by visits on an event.
    it('asks for the visits beside the event', () => {
      const chart = spec({
        insightType: TRENDS,
        events: [{ event: purchases }],
        ...filteredBy(began('$referrerDomain', 'google.com')),
      })
      expect(listed(chart).filters).toEqual(['$country'])
      const { eventFilters } = readFilterQueryParams(searchOf(tileLinks(chart, WINDOW).people?.href), {
        anyEvent: true,
      })
      expect(eventConditionRequest(eventFilters[0], WEEK).propertyFilters).toMatchObject([
        { property: '$referrerDomain', source: PropertySource.SESSION_ENTRY, value: 'google.com' },
      ])
    })

    it("starts where the tile's first bucket does, in the project's zone", () => {
      const range = { ...WEEK, from: new Date('2026-05-01T10:00:00Z') }
      expect(listed(BY_COUNTRY, { ...WINDOW, range, timeZone: 'Asia/Kolkata' }).range).toEqual({
        from: new Date('2026-04-30T18:30:00Z'),
        to: WEEK.to,
      })
    })

    it('takes as many filters as an event does', () => {
      const most = QUERY_LIMITS.eventFilters ?? 0
      expect(listed(spec(signupsWith(most))).filters).toHaveLength(most)
    })

    it.each<[string, InsightQuerySpec, boolean]>([
      ['a tile without bots', trendsOf(steps[0]), false],
      ['a tile with bots', spec({ insightType: TRENDS, events: [steps[0]], includeBots: true }), true],
      [
        'page views split by crawler',
        spec({ insightType: TRENDS, events: [steps[0]], breakdowns: [{ property: '$bot_reason' }] }),
        true,
      ],
    ])('says what the bots switch should be for %s', (_, of, includeBots) => {
      const { people } = tileLinks(of, WINDOW)
      expect(people?.includeBots).toBe(includeBots)
      expect(readIncludeBotsParam(searchOf(people?.href))).toBe(includeBots)
    })

    it.each<[string, InsightQuerySpec]>([
      ['a funnel', STEPS],
      ['retention', RETURNING],
      ['a user flow', PATHS],
      ['several events', TRENDS_OF_TWO],
      [
        'a ranking of people',
        spec({ insightType: TOP_K, topK: { dimension: TopKQuery_Dimension.USER, metric: TOTAL, limit: 20 } }),
      ],
      ['crawler requests', trendsOf({ event: { kind: 'crawler_request' } })],
      [
        "one crawler's page views",
        spec({ insightType: TRENDS, events: [steps[0]], ...filteredBy(is('$bot_reason', 'GPTBot')) }),
      ],
      [
        'filters joined by "or"',
        spec({
          insightType: TRENDS,
          events: [steps[0]],
          filterGroups: [{ operator: OR, filters: [is('a', '1'), is('b', '2')] }],
        }),
      ],
      [
        "more filters than an event takes, with the page's",
        spec({ ...signupsWith(QUERY_LIMITS.eventFilters ?? 0), ...filteredBy(is('$country', 'IN')) }),
      ],
      ['a tile that asks for nothing', spec({ insightType: TRENDS })],
    ])('is missing for %s', (_, of) => {
      expect(tileLinks(of, WINDOW).people).toBeUndefined()
    })
  })

  describe('Open in Insights', () => {
    it("draws the tile's chart", () => {
      expect(asks(opened(searchOf(tileLinks(TRENDS_OF_TWO, WINDOW).insights).slice(1)).spec)).toEqual(
        asks(TRENDS_OF_TWO),
      )
    })

    it("keeps a funnel's conversion window, its step timing and what it counts once per", () => {
      const funnel = spec({
        insightType: FUNNEL,
        events: steps,
        conversionWindow: { seconds: 5400n },
        includeStepTiming: true,
        sameProperties: ['attempt_id'],
      })
      const { insights } = tileLinks(funnel, WINDOW)
      expect(insights).toBeDefined()
      expect(asks(opened(searchOf(insights).slice(1)).spec)).toEqual(asks(funnel))
    })

    it('keeps a funnel over time, by the bars of its board', () => {
      const overTime = spec({ insightType: FUNNEL, events: steps, includePoints: true })
      const { insights } = tileLinks(overTime, { ...WINDOW, granularity: Granularity.WEEK })
      const there = readFilterQueryParams(searchOf(insights))
      expect(there).toMatchObject({ includePoints: true, granularity: Granularity.WEEK })
      expect(asks(opened(searchOf(insights).slice(1)).spec)).toEqual(asks(overTime))
    })

    it("keeps a ranking's own limit", () => {
      const best = spec({
        insightType: TOP_K,
        topK: {
          dimension: TopKQuery_Dimension.PROPERTY,
          property: 'product',
          scope: { kind: 'purchase' },
          metric: AggregationType.TOTAL,
          limit: 8,
        },
      })
      expect(asks(opened(searchOf(tileLinks(best, WINDOW).insights).slice(1)).spec)).toEqual(asks(best))
    })

    // The page has no weeks for these two, so by itself it would start them on the Friday.
    it.each([
      ['how often', TIMES_EACH],
      ['the hours of a week', HOURS_OF_WEEK],
    ])('takes the days that a tile of %s counts on a board by week', (_, of) => {
      const { insights } = tileLinks(of, { ...WINDOW, granularity: Granularity.WEEK })
      expect(readFilterQueryParams(searchOf(insights)).timeRange).toEqual({
        from: new Date('2026-04-26T00:00:00Z'),
        to: WEEK.to,
      })
    })

    // The clocks go back in New York on the first day of the second year, which has 25 hours.
    it.each([
      ['UTC', '2025-03-02T00:00:00Z', '2026-03-02T12:00:00Z', '2025-03-03T00:00:00Z'],
      ['America/New_York', '2025-11-02T04:00:00Z', '2026-11-02T15:00:00Z', '2025-11-03T05:00:00Z'],
    ])("starts the hours of a board's own year a day later, as their tile does, in %s", (timeZone, from, to, start) => {
      const board = { range: { from: new Date(from), to: new Date(to) }, granularity: Granularity.WEEK, timeZone }
      const { insights, events, people } = tileLinks(HOURS_OF_WEEK, board)
      const starts = [insights, events?.href, people?.href].map(
        href => readFilterQueryParams(searchOf(href)).timeRange?.from,
      )
      expect(starts).toEqual(Array.from({ length: 3 }, () => new Date(start)))
    })

    it('keeps a filter by visits', () => {
      const chart = spec({ insightType: TRENDS, events: [steps[0]], ...filteredBy(began('$pathname', '/search')) })
      const { insights = '' } = tileLinks(chart, WINDOW)
      expect(opened(insights.slice('/insights?'.length)).spec.filterGroups[0].filters).toMatchObject([
        { property: '$pathname', source: PropertySource.SESSION_ENTRY, value: '/search' },
      ])
    })

    it('keeps the filters of a chart that names no event', () => {
      const { propFilters } = readFilterQueryParams(searchOf(tileLinks(anyEvent(), WINDOW).insights))
      expect(propertiesOf(propFilters)).toEqual(['$browser', '$country'])
    })

    it("moves them out of a user flow's own scope", () => {
      const flow = spec({
        insightType: USER_FLOW,
        userFlow: {
          scope: { filters: [is('$country', 'IN')] },
          nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
          groupBy: UserFlowQuery_GroupBy.SESSION,
        },
      })
      const { propFilters, userFlowConfig } = readFilterQueryParams(searchOf(tileLinks(flow, WINDOW).insights))
      expect(propertiesOf(propFilters)).toEqual(['$country'])
      expect(userFlowConfig.scope).toEqual({ kind: '', filters: [] })
    })

    // There they would choose who counts, not which steps are drawn.
    it('leaves them where they are with an event that the paths start at', () => {
      const flow = spec({
        insightType: USER_FLOW,
        userFlow: {
          after: { kind: 'signup' },
          scope: { filters: [is('$country', 'IN')] },
          nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
        },
      })
      const { propFilters, userFlowConfig } = readFilterQueryParams(searchOf(tileLinks(flow, WINDOW).insights))
      expect(propFilters).toEqual([])
      expect(propertiesOf(userFlowConfig.scope.filters)).toEqual(['$country'])
    })

    it("counts them toward a chart's most", () => {
      expect(tileLinks(anyEvent(groupsOf((QUERY_LIMITS.groupFilters ?? 0) - 1)), WINDOW).insights).toBeDefined()
      expect(tileLinks(anyEvent(groupsOf(QUERY_LIMITS.groupFilters ?? 0)), WINDOW).insights).toBeUndefined()
    })
  })

  it.each([
    ['a retention that adds up', SPENT_SINCE_FIRST],
    ['a return on ad spend', RETURN],
    ['who came back then or later', spec(ON_OR_AFTER.spec)],
    ['who came back by 24-hour days', spec(ROLLING_DAYS.spec)],
  ])('has only Open in Insights for %s', (_, of) => {
    expect(tileLinks(of, WINDOW)).toEqual({ insights: expect.stringMatching(/^\/insights\?/) })
  })

  it.each([
    ['how often', TIMES_EACH],
    ['what each person paid', PAID_BY_EACH],
    ['the hours of a week', HOURS_OF_WEEK],
  ])('has every link for %s', (_, of) => {
    const { insights, events, people } = tileLinks(of, WINDOW)
    const pages = [insights, events?.href, people?.href].map(href => href?.split('?')[0])
    expect(pages).toEqual(['/insights', '/events', '/profiles'])
  })

  // A list of everybody who did the event would pass for the people that the chart calls lost.
  it('has no people for New and lost', () => {
    const { insights, events, people } = tileLinks(WHO_LEFT, WINDOW)
    expect([insights, events?.href].map(href => href?.split('?')[0])).toEqual(['/insights', '/events'])
    expect(people).toBeUndefined()
  })

  it.each([
    ['one event', WHO_LEFT],
    ['any event', WHO_LEFT_ON_IOS],
  ])('opens New and lost of %s as it is', (_, of) => {
    const { insights } = tileLinks(of, WINDOW)
    expect(asks(opened(searchOf(insights).slice(1)).spec)).toEqual(asks(of))
  })

  it('reads events and people from what the page asks, where a list leaves a filter of its own out', () => {
    const page = spec({ insightType: TRENDS, events: [steps[0]], ...filteredBy(is('$country', 'IN')) })
    const { insights, events, people } = tileLinks(trendsOf(steps[0]), WINDOW, page)
    const filtersOf = (href: string | undefined) => propertiesOf(readFilterQueryParams(searchOf(href)).propFilters)
    expect([insights, events?.href].map(filtersOf)).toEqual([[], ['$country']])
    const [entry] = readFilterQueryParams(searchOf(people?.href)).eventFilters
    expect(propertiesOf(entry.filters)).toEqual(['$country'])
  })
})

describe('partLinks', () => {
  // A filter as its chip has it, after where its property comes from.
  const told = (filter: ActiveFilter) => {
    const asks = filter.kind === 'single' ? filter.value : FilterOperator[filter.operator]
    return `${PropertySource[filter.source]} ${filter.property} ${asks}`
  }
  // What the Events page lists, read back from the link.
  const listed = (of: InsightQuerySpec, part?: ChartPart) => {
    const { events } = partLinks(of, WEEK, part)
    expect(events?.href).toMatch(/^\/events\?/)
    const read = readFilterQueryParams(events?.href.slice('/events'.length) ?? '')
    expect(read.parseWarning).toBeNull()
    expect(read.timeRange).toEqual(WEEK)
    return {
      events: read.eventFilters.map(({ kind, filters }) => [kind, ...filters.map(told)]),
      filters: read.propFilters.map(told),
    }
  }
  // Who the Profiles page lists: the event with its filters, and what each person's number is made of.
  const who = (of: InsightQuerySpec, part?: ChartPart) => {
    const { people } = partLinks(of, WEEK, part)
    expect(people?.href).toMatch(/^\/profiles\?/)
    const read = readFilterQueryParams(people?.href.slice('/profiles'.length) ?? '', { anyEvent: true })
    expect(read).toMatchObject({ propFilters: [], timeRange: WEEK, parseWarning: null })
    expect(read.eventFilters).toHaveLength(1)
    const [entry] = read.eventFilters
    return { did: [entry.kind, ...entry.filters.map(told)], measure: eventConditionRequest(entry, WEEK).measure }
  }
  const signups = { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL }
  const splitBy = (...properties: string[]) => ({
    breakdowns: properties.map(property => ({ property })),
    breakdownLimit: 25,
  })
  const anyEventBy = (dimension: TopKQuery_Dimension, property = '') =>
    spec({
      insightType: TOP_K,
      topK: {
        dimension,
        property,
        scope: { filters: [is('$country', 'IN')] },
        metric: AggregationType.TOTAL,
        limit: 10,
      },
    })

  it('lists the one event a line counts, by its own filters', () => {
    const filters = ['AUTO $browser Firefox', 'CUSTOM amount 10']
    expect(listed(TRENDS_OF_TWO, { events: [0] })).toEqual({ events: [['signup', 'AUTO $country IN']], filters })
    expect(listed(TRENDS_OF_TWO, { events: [1] })).toEqual({ events: [['purchase']], filters })
  })

  it('lists every event that a formula reads', () => {
    expect(listed(TRENDS_OF_TWO, { events: [0, 1] }).events).toEqual([['signup', 'AUTO $country IN'], ['purchase']])
  })

  it('lists them beside a formula that reads others', () => {
    const chart = spec({
      insightType: TRENDS,
      events: ['visit', 'signup', 'purchase'].map(kind => ({ event: { kind }, hidden: true })),
      formulas: [{ expression: 'A / 100' }, { expression: 'C / B' }],
    })
    expect(listed(chart, { events: [1, 2] }).events).toEqual([['signup'], ['purchase']])
  })

  it("asks for a split's values beside the chart's own filters", () => {
    expect(listed(TRENDS_OF_TWO, { events: [1], values: { $os: 'iOS', plan: 'pro' } }).filters).toEqual([
      'AUTO $browser Firefox',
      'CUSTOM amount 10',
      'AUTO $os iOS',
      'CUSTOM plan pro',
    ])
  })

  it("asks for a split's value beside the page that visits began on", () => {
    const chart = spec({
      insightType: TRENDS,
      events: [signups],
      ...filteredBy(began('$pathname', '/search')),
      ...splitBy('$pathname'),
    })
    expect(listed(chart, { events: [0], values: { $pathname: '/cart' } }).filters).toEqual([
      'SESSION_ENTRY $pathname /search',
      'AUTO $pathname /cart',
    ])
  })

  it('asks for a value once, also where the chart asks for it already', () => {
    const chart = spec({
      insightType: TRENDS,
      events: [signups],
      ...filteredBy(is('$browser', 'Firefox')),
      ...splitBy('$browser'),
    })
    expect(listed(chart, { events: [0], values: { $browser: 'Firefox' } }).filters).toEqual(['AUTO $browser Firefox'])
  })

  it('asks for the events without a property, where the split had no value', () => {
    const chart = spec({ insightType: TRENDS, events: [signups], ...splitBy('$os', 'plan') })
    expect(listed(chart, { events: [0], values: { $os: '', plan: 'pro' } }).filters).toEqual([
      'AUTO $os IS_NOT_SET',
      'CUSTOM plan pro',
    ])
  })

  it.each<[string, InsightQuerySpec, ChartPart, string[][], string[]]>([
    [
      'a kind of the row of any event',
      spec({ insightType: TRENDS, events: [{ event: { filters: [is('$country', 'IN')] } }] }),
      { events: [0], kind: 'signup' },
      [['signup', 'AUTO $country IN']],
      [],
    ],
    ['any event, for one line of them', anyEventInIndia(true), { events: [0], kind: '' }, [], ['AUTO $country IN']],
    [
      'a kind of that row beside a named one',
      spec({ insightType: TRENDS, events: [signups, { event: {} }] }),
      { events: [1], kind: 'purchase' },
      [['purchase']],
      [],
    ],
    [
      "a ranking's event",
      anyEventBy(TopKQuery_Dimension.EVENT_KIND),
      { kind: 'purchase' },
      [['purchase', 'AUTO $country IN']],
      [],
    ],
    [
      'an event of a ranking without a scope',
      spec({
        insightType: TOP_K,
        topK: { dimension: TopKQuery_Dimension.EVENT_KIND, metric: AggregationType.TOTAL, limit: 10 },
      }),
      { kind: 'purchase' },
      [['purchase']],
      [],
    ],
    [
      "a ranking's value",
      TOP_PAGES,
      { values: { $pathname: '/pricing' } },
      [['page_view', 'AUTO $country IN']],
      ['AUTO $browser Firefox', 'AUTO $pathname /pricing'],
    ],
    [
      "a ranking's value, of any event",
      anyEventBy(TopKQuery_Dimension.PROPERTY, 'plan'),
      { values: { plan: 'pro' } },
      [],
      ['CUSTOM plan pro', 'AUTO $country IN'],
    ],
    [
      "a ranking's value that is called as the rest of a split is",
      anyEventBy(TopKQuery_Dimension.PROPERTY, 'plan'),
      { values: { plan: '$others' } },
      [],
      ['CUSTOM plan $others', 'AUTO $country IN'],
    ],
    [
      "a map's country",
      BY_COUNTRY,
      { values: { $country: 'IN' } },
      [['purchase', 'CUSTOM amount 10']],
      ['AUTO $country IN'],
    ],
  ])('lists %s, and who did that', (_, of, part, events, filters) => {
    expect(listed(of, part)).toEqual({ events, filters })
    // All of the filters are on the event there.
    const [[kind, ...own] = ['']] = events
    expect(who(of, part).did.toSorted()).toEqual([kind, ...own, ...filters].toSorted())
  })

  it("has each person's number by the measure of the part, or else how often they did it", () => {
    const amount = { aggregation: ProfileListEventAggregation.SUM, property: 'amount' }
    expect(who(TRENDS_OF_TWO, { events: [1], values: { $os: 'iOS', plan: 'pro' } })).toEqual({
      did: ['purchase', 'AUTO $browser Firefox', 'CUSTOM amount 10', 'AUTO $os iOS', 'CUSTOM plan pro'],
      measure: amount,
    })
    expect(who(TRENDS_OF_TWO, { events: [0] }).measure).toBeUndefined()
    expect(who(BY_COUNTRY, { values: { $country: 'IN' } }).measure).toEqual(amount)
  })

  it("has how often they did it for a formula's line that is an amount over a count", () => {
    const purchase = { event: { kind: 'purchase' }, hidden: true }
    const chart = spec({
      insightType: TRENDS,
      events: [
        { ...purchase, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
        { ...purchase, aggregation: AggregationType.TOTAL },
        { ...purchase, aggregation: AggregationType.UNIQUE_USERS },
      ],
      formulas: [{ expression: 'A / B' }, { expression: 'A / C' }],
    })
    expect(who(chart, { events: [0, 1] })).toEqual({ did: ['purchase'], measure: undefined })
    // An amount for each person is made of what each of them has.
    expect(who(chart, { events: [0, 2] }).measure).toEqual({
      aggregation: ProfileListEventAggregation.SUM,
      property: 'amount',
    })
  })

  it.each<[string, InsightQuerySpec, ChartPart]>([
    ['a funnel', STEPS, {}],
    ['a retention', RETURNING, {}],
    ['a retention that adds up', SPENT_SINCE_FIRST, {}],
    ['a user flow', PATHS, {}],
    ['a week of New and lost', WHO_LEFT, {}],
    [
      'what is outside the top values',
      spec({ insightType: TRENDS, events: [signups], ...splitBy('$os', 'plan') }),
      { events: [0], values: { $os: '$others', plan: '$others' } },
    ],
    [
      'a chart whose filters are joined by "or"',
      spec({
        insightType: TRENDS,
        events: [signups],
        filterGroups: [{ operator: OR, filters: [is('a', '1'), is('b', '2')] }],
        ...splitBy('$os'),
      }),
      { events: [0], values: { $os: 'iOS' } },
    ],
    [
      'a value longer than a filter takes',
      spec({ insightType: TRENDS, events: [signups], ...splitBy('plan') }),
      { events: [0], values: { plan: 'p'.repeat((QUERY_LIMITS.valueLength ?? 0) + 1) } },
    ],
    // A session goes by its first page, or its last, and Events would list every view of that page.
    [
      'a split of sessions',
      spec({
        insightType: TRENDS,
        session: { metric: SessionMetric.ENTRY, scope: { kind: 'page_view' } },
        ...splitBy('$pathname'),
      }),
      { values: { $pathname: '/pricing' } },
    ],
  ])('has no link for %s', (_, of, part) => {
    expect(partLinks(of, WEEK, part)).toEqual({})
  })

  // The Events page takes fewer filters than an event does.
  it('has only the people for a value that is one filter too many for Events', () => {
    const chart = spec({
      insightType: TRENDS,
      events: [signups],
      ...groupsOf(QUERY_LIMITS.explorerFilters ?? 0),
      ...splitBy('$os'),
    })
    const part = { events: [0], values: { $os: 'iOS' } }
    expect(partLinks(chart, WEEK, part).events).toBeUndefined()
    expect(who(chart, part).did).toContain('AUTO $os iOS')
  })

  it.each<[string, InsightQuerySpec, ChartPart]>([
    ['several lines', TRENDS_OF_TWO, {}],
    ['a formula that reads several', TRENDS_OF_TWO, { events: [0, 1] }],
    [
      'a ranking of people',
      spec({ insightType: TOP_K, topK: { dimension: TopKQuery_Dimension.USER, scope: { kind: 'visit' }, limit: 10 } }),
      {},
    ],
    [
      'a bot',
      spec({ insightType: TRENDS, events: [signups], ...splitBy('$bot_reason') }),
      { events: [0], values: { $bot_reason: 'GPTBot' } },
    ],
  ])('has only the events for %s', (_, of, part) => {
    expect(partLinks(of, WEEK, part)).toEqual({ events: expect.anything() })
  })

  it('lists all of the chart where it is told no part', () => {
    expect(listed(TRENDS_OF_TWO)).toEqual({
      events: [['signup', 'AUTO $country IN'], ['purchase']],
      filters: ['AUTO $browser Firefox', 'CUSTOM amount 10'],
    })
    const sessions = spec({
      insightType: TRENDS,
      session: { metric: SessionMetric.SESSIONS, scope: { kind: 'page_view' } },
    })
    expect(listed(sessions, { values: {} }).events).toEqual([['page_view']])
    expect(who(sessions, { values: {} }).did).toEqual(['page_view'])
    expect(who(spec({ insightType: TRENDS, events: [signups], ...splitBy('$os') })).did).toEqual(['signup'])
  })

  it.each<[string, SpecInit, ChartPart, boolean | undefined]>([
    ['as the chart has it', { includeBots: true }, {}, true],
    ['off where the chart has none', {}, {}, false],
    ['on where only its split asks for bots', splitBy('$bot_reason'), { values: { $bot_reason: '' } }, true],
    ['to Events for a bot of its own', splitBy('$bot_reason'), { values: { $bot_reason: 'GPTBot' } }, undefined],
  ])('leaves the bots switch %s', (_, chart, part, includeBots) => {
    const of = spec({ insightType: TRENDS, events: [signups], ...chart })
    const { events, people } = partLinks(of, WEEK, { events: [0], ...part })
    expect([events?.includeBots, people?.includeBots]).toEqual([includeBots, includeBots])
  })

  it("leaves the chart's own query as it was", () => {
    const before = clone(InsightQuerySpecSchema, TRENDS_OF_TWO)
    partLinks(TRENDS_OF_TWO, WEEK, { events: [1], values: { $os: 'iOS', plan: 'pro' } })
    expect(TRENDS_OF_TWO).toEqual(before)
  })

  describe("of a funnel's step", () => {
    const funnelBy = (...properties: string[]) =>
      spec({ insightType: FUNNEL, events: steps, ...splitBy(...properties) })
    const DROPPED: ChartPart = { funnel: { side: 'before', step: 2 } }

    // What the Profiles page reads from the link.
    const listOf = (of: InsightQuerySpec, part: ChartPart) => {
      const { events, people } = partLinks(of, WEEK, part)
      expect(events).toBeUndefined()
      const [page, search] = people?.href.split('?') ?? []
      expect(page).toBe('/profiles')
      const { funnelPeople, eventFilters, propFilters, timeRange, parseWarning } = readFilterQueryParams(`?${search}`)
      expect([eventFilters, propFilters, parseWarning]).toEqual([[], [], null])
      expect(timeRange).toEqual(WEEK)
      return { ...funnelPeople, includeBots: people?.includeBots }
    }

    it.each<[string, InsightQuerySpec, ChartPart, object]>([
      ['who completed it', STEPS, { funnel: { side: 'completed', step: 1 } }, { side: 'completed', step: 1 }],
      ['who dropped off before it', STEPS, DROPPED, { side: 'before', step: 2 }],
      [
        'who did in one part of a split',
        funnelBy('$os'),
        { ...DROPPED, values: { $os: 'iOS' } },
        { part: { $os: 'iOS' } },
      ],
      ['who did without the property', funnelBy('$os'), { ...DROPPED, values: { $os: '' } }, { part: { $os: '' } }],
      ['who did where a chart has one part, without a split', STEPS, { ...DROPPED, values: {} }, { side: 'before' }],
    ])('lists %s, by the whole query', (_, of, part, people) => {
      const { spec: asked, ...list } = listOf(of, part)
      expect(list).toMatchObject(people)
      expect('part' in list).toBe('part' in people)
      expect(asked).toEqual(of)
    })

    it('lists them where Insights has no address for the chart', () => {
      const either = spec({
        insightType: FUNNEL,
        events: steps,
        filterGroups: [{ operator: OR, filters: [is('a', '1'), is('b', '2')] }],
      })
      expect(chartHref(either, WEEK, Granularity.DAY)).toBeUndefined()
      expect(listOf(either, DROPPED).spec).toEqual(either)
    })

    // Its list has them where the chart does, and the switch is what the page has for its other lists.
    it.each([true, false])("leaves the page's bots switch alone, with bots %s", includeBots => {
      const of = spec({ insightType: FUNNEL, events: steps, includeBots })
      expect(listOf(of, DROPPED)).toMatchObject({ includeBots: undefined, spec: { includeBots } })
    })

    it.each<[string, InsightQuerySpec, ChartPart]>([
      ['the funnel as a whole', STEPS, {}],
      ['a part of it without a step', funnelBy('$os'), { values: { $os: 'iOS' } }],
      ['what is outside the top values', funnelBy('$os'), { ...DROPPED, values: { $os: '$others' } }],
      [
        'AI crawlers',
        spec({ insightType: FUNNEL, events: [{ event: { kind: 'crawler_request' } }, ...steps] }),
        DROPPED,
      ],
      ['parts of bots', funnelBy('$bot_reason'), { ...DROPPED, values: { $bot_reason: 'GPTBot' } }],
    ])('has no link for %s', (_, of, part) => {
      expect(Object.values(partLinks(of, WEEK, part)).filter(Boolean)).toEqual([])
    })
  })
})

describe('the links of a chart of a saved event', () => {
  const LISTED = [SIGNED_UP, TRACKED, OLD_TRIAL]
  const inIndia = (kind: string) => ({ event: { kind, filters: [is('$country', 'IN')] } })
  const chart = (...events: NonNullable<SpecInit['events']>) =>
    spec({ insightType: TRENDS, events, ...filteredBy(is('$browser', 'Firefox')) })
  // The events that a page lists, each with its filters, and the page's own filters.
  const listed = (link: { href: string } | undefined) => {
    if (!link) return undefined
    const read = readFilterQueryParams(link.href.slice(link.href.indexOf('?')), { anyEvent: true })
    const told = ({ property }: ActiveFilter) => property
    return [...read.eventFilters.map(({ kind, filters }) => [kind, ...filters.map(told)]), read.propFilters.map(told)]
  }
  const linksOf = (of: InsightQuerySpec, saved: typeof LISTED | null = LISTED) => {
    const window = { range: WEEK, granularity: Granularity.DAY, timeZone: 'UTC', saved }
    const { events, people } = tileLinks(of, window)
    // A tile's menu and a point of its chart lead to the same.
    expect(partLinks(of, WEEK, {}, saved)).toEqual({ events, people })
    return { events: listed(events), people: listed(people) }
  }

  it('list the events that it counts, each with its filters and those of the row', () => {
    expect(linksOf(chart(inIndia(SIGNED_UP_KIND), { event: { kind: 'purchase' } })).events).toEqual([
      ['page_view', '$pathname', '$country'],
      ['account_created', '$country'],
      ['purchase'],
      ['$browser'],
    ])
  })

  it('list no people of several events, and those of one that counts a single one', () => {
    expect(linksOf(chart(inIndia(SIGNED_UP_KIND))).people).toBeUndefined()
    const [views] = SIGNED_UP.events
    expect(linksOf(chart(inIndia(SIGNED_UP_KIND)), [{ ...SIGNED_UP, events: [views] }]).people).toEqual([
      ['page_view', '$pathname', '$country', '$browser'],
      [],
    ])
  })

  it('are missing while nobody knows what one of its rows counts', () => {
    const none = { events: undefined, people: undefined }
    const both = chart({ event: { kind: 'purchase' } }, inIndia(SIGNED_UP_KIND))
    expect(linksOf(both, null)).toEqual(none)
    expect(linksOf(chart({ event: { kind: 'purchase' } }, inIndia(OLD_TRIAL_KIND)))).toEqual(none)
  })

  it('are missing where that is more than Events lists', () => {
    const most = QUERY_LIMITS.explorerEvents ?? 0
    const others = Array.from({ length: most - 1 }, (_, i) => ({ event: { kind: `event_${i}` } }))
    const total = { insightType: SEGMENTATION, events: [...others, { event: { kind: TRACKED_KIND } }] }
    expect(linksOf(spec(total)).events).toBeUndefined()
    expect(linksOf(spec({ ...total, events: total.events.slice(1) })).events).toHaveLength(most + 1)
  })

  it("list the people of a funnel's step, but for one that only AI crawlers get to", () => {
    const funnel = (kind: string) =>
      spec({ insightType: FUNNEL, events: [{ event: { kind: 'page_view' } }, { event: { kind } }] })
    const askedFor = (of: InsightQuerySpec, saved: typeof LISTED | null) => {
      const { people } = partLinks(of, WEEK, { funnel: { side: 'completed', step: 2 } }, saved)
      return people && readFilterQueryParams(people.href.slice(people.href.indexOf('?'))).funnelPeople?.spec
    }
    expect(askedFor(funnel(SIGNED_UP_KIND), LISTED)).toEqual(funnel(SIGNED_UP_KIND))
    expect(askedFor(funnel(READ_KIND), [READ])).toEqual(funnel(READ_KIND))
    expect(askedFor(funnel(READ_BY_AI_KIND), [READ_BY_AI])).toBeUndefined()
    // It could be one of those.
    expect(askedFor(funnel(SIGNED_UP_KIND), null)).toBeUndefined()
  })

  // Insights includes them for such an event by itself. As somebody's choice they would stay for the next one.
  it.each([
    ['none for an event that needs them', READ_BY_AI_KIND, false],
    ['those that somebody chose', SIGNED_UP_KIND, true],
  ])('bring to Insights the bots of a chart: %s', (_, kind, brought) => {
    const of = spec({ insightType: TRENDS, events: [{ event: { kind } }], includeBots: true })
    const saved = [READ_BY_AI, SIGNED_UP]
    const note = create(AnnotationSchema, { chartQuery: of, startTime: timestampFromDate(WEEK.from) })
    const hrefs = [
      tileLinks(of, { range: WEEK, granularity: Granularity.DAY, timeZone: 'UTC', saved }).insights,
      noteChartHref(note, 'UTC', saved),
    ]
    expect(hrefs.map(href => readIncludeBotsParam(href?.slice(href.indexOf('?'))))).toEqual([brought, brought])
  })

  it('open it in Insights as it is', () => {
    const { insights } = tileLinks(chart(inIndia(SIGNED_UP_KIND)), {
      range: WEEK,
      granularity: Granularity.DAY,
      timeZone: 'UTC',
      saved: null,
    })
    expect(opened(insights?.slice(insights.indexOf('?') + 1) ?? '').spec.events).toMatchObject([
      inIndia(SIGNED_UP_KIND),
    ])
  })
})

describe('a place in a flow of people', () => {
  const { UNSPECIFIED, PICKED, CAME_BACK_LATER, MORE_STEPS, ARRIVED } = UserFlowNode_Role
  const place = (depth: number, label: string, role = UNSPECIFIED) => ({ depth, label, role })
  const FAQ = place(1, 'faq_opened')
  const userFlow = {
    nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
    after: { kind: 'signup', filters: [is('$country', 'IN')] },
    leaveOut: ['scroll'],
    maxHops: 4,
  }
  const paths = (init: Omit<SpecInit, '$typeName' | '$unknown'> = {}) =>
    spec({ insightType: USER_FLOW, userFlow, ...init })
  const peopleAt = (path: ChartPart['path'], of = paths()) => partLinks(of, WEEK, { path })

  it.each<[string, NonNullable<ChartPart['path']>]>([
    ['who did a step', { node: FAQ }],
    ['who did nothing after it', { node: FAQ, ended: true }],
    ['who went on from it', { node: FAQ, next: place(2, 'app_open') }],
    ['who came back later', { node: place(1, '$came_back_later', CAME_BACK_LATER) }],
    ['everybody', { node: place(0, 'signup', PICKED) }],
  ])('leads to Profiles with %s, by the whole query and nothing beside it', (_, path) => {
    // An address of Insights can't say this, so the chart has no page of its own there, but its people have.
    const either = [{ operator: OR, filters: [is('$os', 'iOS'), is('$os', 'Android')] }]
    const of = paths({ filterGroups: either, includeCookieless: true })
    const { events, people } = peopleAt(path, of)
    expect(events).toBeUndefined()
    // Bots are in it where they are in the flow, so no switch has a say.
    expect(people?.includeBots).toBeUndefined()

    const [page, search] = (people?.href ?? '').split('?')
    expect(page).toBe('/profiles')
    const { pathPeople, ...read } = readFilterQueryParams(`?${search}`)
    const { spec: asked = of, ...at } = pathPeople ?? {}
    expect({ asked: asks(asked), at }).toEqual({ asked: asks(of), at: path })
    expect(read).toMatchObject({ eventFilters: [], propFilters: [], timeRange: WEEK, parseWarning: null })
  })

  it.each<[string, NonNullable<ChartPart['path']>]>([
    ['the rarer steps together', { node: place(1, '$others') }],
    ['who went on to one of them', { node: FAQ, next: place(2, '$others') }],
    ['more steps than there is room for', { node: place(2, '$more_steps', MORE_STEPS) }],
    ['those who are there already', { node: place(1, '$arrived', ARRIVED) }],
  ])('leads nowhere from %s', (_, path) => {
    expect(peopleAt(path)).toEqual({ people: undefined })
  })

  // A crawler has no profile.
  it('leads nowhere from the paths of crawlers', () => {
    const userFlow = { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, after: { kind: 'crawler_request' } }
    expect(peopleAt({ node: FAQ }, paths({ userFlow }))).toEqual({ people: undefined })
  })
})

describe('insteadLink', () => {
  const LIMIT = { conversionWindow: { seconds: 604_800n } }
  const SAVED = '@d4v6t2a9o3g1f5u7b0r8'
  const shop = (init: SpecInit = LIMIT) =>
    spec({
      insightType: FUNNEL,
      events: [
        { event: { kind: 'price_list_opened', filters: [is('$country', 'IN')] } },
        { event: { kind: 'cart_added' } },
        { event: { kind: 'purchase', filters: [over('amount', '10')] } },
      ],
      ...init,
    })
  const instead = (funnel: InsightQuerySpec, step: number, range = WEEK) => {
    const href = insteadLink(funnel, step, range)?.href
    return href === undefined ? undefined : opened(href.slice('/insights?'.length))
  }
  const days = (within: { seconds: bigint } | undefined) => Number(within?.seconds) / 86_400

  it('opens what people did after the step before, instead of the step', () => {
    const { spec: asked, timeRange } = instead(shop(), 3) ?? {}
    expect(timeRange).toEqual(WEEK)
    expect(asked?.userFlow).toMatchObject({
      after: { kind: 'cart_added', filters: [] },
      before: { kind: 'purchase', filters: [{ property: 'amount', value: '10' }] },
      within: { seconds: 604_800n },
      didNotArrive: true,
      leaveOut: [],
    })
    expect(asked?.filterGroups).toEqual([])
    expect(instead(shop(), 2)?.spec.userFlow?.after).toMatchObject({
      kind: 'price_list_opened',
      filters: [{ property: '$country', value: 'IN' }],
    })
  })

  it('is there for those who dropped off before a step, and not for those who completed it', () => {
    const of = (side: 'before' | 'completed') => partLinks(shop(), WEEK, { funnel: { side, step: 3 } })
    expect(of('before').instead).toEqual(insteadLink(shop(), 3, WEEK))
    expect(of('completed').people).toBeDefined()
    expect(of('completed').instead).toBeUndefined()
  })

  // Paths know the step before, and nothing of those before that one.
  it.each([
    [2, false],
    [3, true],
  ])("tells whether the page has people whom the funnel doesn't count: step %s", (step, hasSkippers) => {
    expect(insteadLink(shop(), step, WEEK)?.hasSkippers).toBe(hasSkippers)
  })

  // A funnel asks them of every step, and paths of the first event alone.
  it("has the chart's filters on both events", () => {
    const { userFlow, filterGroups } = instead(shop({ ...LIMIT, ...filteredBy(is('$os', 'iOS')) }), 2)?.spec ?? {}
    const asksOf = (event?: { filters: { property: string }[] }) => event?.filters.map(({ property }) => property)
    expect([asksOf(userFlow?.after), asksOf(userFlow?.before), filterGroups]).toEqual([
      ['$country', '$os'],
      ['$os'],
      [],
    ])
  })

  it.each([true, false])('counts bots and visitors without cookies where the funnel does: %s', has => {
    const of = shop({ ...LIMIT, includeBots: has, includeCookieless: has })
    expect(instead(of, 2)?.spec).toMatchObject({ includeBots: has, includeCookieless: has })
  })

  it('is there up to the longest time that a path can take, and missing past it', () => {
    const MONTH = 30n * 86_400n
    const within = (seconds: bigint) => instead(shop({ conversionWindow: { seconds } }), 2)?.spec.userFlow?.within
    expect(within(MONTH)).toMatchObject({ seconds: MONTH })
    expect(within(MONTH + 1n)).toBeUndefined()
  })

  describe('in a funnel without a time limit', () => {
    const NOON = new Date(2026, 5, 30, 12, 34)
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(NOON)
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it.each<[string, { from: Date; to: Date }, number]>([
      ['a week that ends now', { from: new Date(2026, 5, 23), to: NOON }, 8],
      ['a chart that is some hours old', { from: new Date(2026, 5, 29), to: new Date(2026, 5, 30, 8) }, 2],
      ['dates to the end of today', { from: new Date(2026, 5, 28), to: new Date(2026, 5, 30, 23, 59, 59, 999) }, 3],
      // They begin at midnight, so they are some hours longer than a path can take.
      ['the last 30 days', { from: new Date(2026, 4, 31), to: NOON }, 30],
    ])('gives people as long as the dates: %s', (_, range, most) => {
      expect(days(instead(shop({}), 2, range)?.spec.userFlow?.within)).toBe(most)
    })

    // On the last evening they are 31 days and half an hour long.
    it('is there for the last 30 days when the clocks were set back in them', () => {
      const zone = process.env.TZ
      process.env.TZ = 'America/New_York'
      onTestFinished(() => void (process.env.TZ = zone))
      const now = new Date(2026, 10, 2, 23, 30)
      vi.setSystemTime(now)
      expect(days(instead(shop({}), 2, { from: new Date(2026, 9, 3), to: now })?.spec.userFlow?.within)).toBe(30)
    })

    // Who got there on day 40 did so in the funnel, and not on a path.
    it.each([
      ['a day more', new Date(2026, 4, 30)],
      ['a quarter', new Date(2026, 3, 1)],
    ])('is missing for dates that no path is as long as: %s', (_, from) => {
      expect(instead(shop({}), 2, { from, to: NOON })).toBeUndefined()
      expect(instead(shop(), 2, { from, to: NOON })).toBeDefined()
    })

    // Who got there after the dates did not get there in the funnel, but on a path they did.
    it('is missing for dates that are over', () => {
      const lastWeek = { from: new Date(2026, 5, 22), to: new Date(2026, 5, 29, 23, 59, 59, 999) }
      expect(instead(shop({}), 2, lastWeek)).toBeUndefined()
      expect(instead(shop(), 2, lastWeek)).toBeDefined()
    })
  })

  it.each<[string, InsightQuerySpec, number]>([
    ['the first step', shop(), 1],
    ['a step past the last', shop(), 4],
    ['a funnel that counts each try', shop({ ...LIMIT, sameProperties: ['order_id'] }), 2],
    [
      'filters of which one is enough',
      shop({ ...LIMIT, filterGroups: [{ operator: OR, filters: [is('$os', 'iOS'), is('$os', 'Android')] }] }),
      2,
    ],
    [
      'an event that is still to be picked',
      shop({ ...LIMIT, events: [{ event: { kind: 'signup' } }, { event: {} }] }),
      2,
    ],
    ['more filters than an event takes', shop({ ...LIMIT, ...groupsOf(QUERY_LIMITS.eventFilters ?? 0) }), 2],
    // A path asks that of the event it starts at, and a funnel of every step.
    ['a filter by visits', shop({ ...LIMIT, ...filteredBy(began('$pathname', '/search')) }), 2],
    // The server refuses one in a path.
    ['a saved event', shop({ ...LIMIT, events: [{ event: { kind: 'signup' } }, { event: { kind: SAVED } }] }), 2],
    ['the step after one', shop({ ...LIMIT, events: [{ event: { kind: SAVED } }, { event: { kind: 'signup' } }] }), 2],
  ])('is missing for %s', (_, funnel, step) => {
    expect(insteadLink(funnel, step, WEEK)).toBeUndefined()
  })

  it("leaves the funnel's own query as it was", () => {
    const funnel = shop({ ...LIMIT, ...filteredBy(is('$os', 'iOS')) })
    const before = clone(InsightQuerySpecSchema, funnel)
    insteadLink(funnel, 2, WEEK)
    expect(funnel).toEqual(before)
  })
})

describe('chartEvent', () => {
  const eventOf = (chart: SpecInit) => {
    const event = chartEvent(spec(chart))
    return event && plainEvent(event)
  }
  const plain = (event: MessageInitShape<typeof EventFilterSchema>) => plainEvent(create(EventFilterSchema, event))
  const signup = { kind: 'signup', filters: [is('$country', 'IN')] }

  it("has the filters of the chart's one event, and the chart's own", () => {
    const chart = { insightType: TRENDS, events: [{ event: signup }] }
    expect(eventOf({ ...chart, ...filteredBy(is('$browser', 'Firefox'), over('amount', '10')) })).toEqual(
      plain({ kind: 'signup', filters: [is('$country', 'IN'), is('$browser', 'Firefox'), over('amount', '10')] }),
    )
  })

  it.each([
    ['a ranking', TOP_PAGES, { kind: 'page_view', filters: [is('$country', 'IN'), is('$browser', 'Firefox')] }],
    ['a map', BY_COUNTRY, { kind: 'purchase', filters: [over('amount', '10')] }],
    [
      'an event that is counted in two ways',
      spec({
        insightType: TRENDS,
        events: [AggregationType.TOTAL, AggregationType.UNIQUE_USERS].map(aggregation => ({
          event: signup,
          aggregation,
        })),
      }),
      signup,
    ],
    [
      'a formula that leaves the other one out',
      spec({
        insightType: TRENDS,
        events: [
          { event: signup, hidden: true },
          { event: { kind: 'purchase' }, hidden: true },
        ],
        formulas: [{ expression: 'A * 2' }],
      }),
      signup,
    ],
  ])('is the one of %s', (_, chart, event) => {
    expect(eventOf(chart)).toEqual(plain(event))
  })

  it.each<[string, SpecInit]>([
    ['several events', TRENDS_OF_TWO],
    ['any event', { insightType: TOP_K, topK: { scope: { filters: [is('$country', 'IN')] } } }],
    ['a saved event', { insightType: TRENDS, events: [{ event: { kind: TRACKED_KIND } }] }],
    ['no event', { insightType: TRENDS }],
    [
      'sessions, by an event in them',
      { insightType: TRENDS, session: { metric: SessionMetric.SESSIONS, scope: { kind: 'page_view' } } },
    ],
    ['a flow of people', PATHS],
    ['what people spend from their first purchase on', SPENT_SINCE_FIRST],
    [
      'filters of which one is enough',
      {
        insightType: TRENDS,
        events: [{ event: signup }],
        filterGroups: [{ operator: OR, filters: [is('a', '1'), is('b', '2')] }],
      },
    ],
    // No event goes by the visit it was in.
    [
      'visits that began on a page',
      { insightType: TRENDS, events: [{ event: signup }], ...filteredBy(began('$pathname', '/search')) },
    ],
  ])('is none for a chart of %s', (_, chart) => {
    expect(chartEvent(spec(chart))).toBeUndefined()
  })
})

describe('noteLinks', () => {
  const { EQUALS, IN, IS_NOT_SET } = FilterOperator
  type Details = MessageInitShape<typeof AnnotationSchema>['details']
  const wrote = (
    details: Details,
    start = '2026-03-04T09:00:00Z',
    end = '2026-03-04T21:30:00Z',
    origin = Origin.MILESTONE,
  ) =>
    create(AnnotationSchema, {
      origin,
      details,
      startTime: timestampFromDate(new Date(start)),
      endTime: timestampFromDate(new Date(end)),
    })
  const fromSite = (start?: string, end?: string, referrerDomain = 'x.dev') =>
    wrote({ case: 'trafficSource', value: { referrerDomain, visitorCount: 9n } }, start, end)
  const pageOf = (path: string) => wrote({ case: 'pageLaunch', value: { path, visitorCount: 9n } })
  const FILM = {
    idProperty: 'content_id',
    contentId: '73104',
    peakDayVisitorCount: 9n,
    peakDayStartTime: timestampFromDate(new Date('2026-03-04T00:00:00Z')),
  }
  // First opened that morning, and last a day later.
  const film = (fields: object = {}) =>
    wrote({ case: 'contentLaunch', value: { ...FILM, ...fields } }, '2026-03-04T08:30:00Z', '2026-03-05T21:30:00Z')
  const milestone = (of: 'bestDay' | 'firstAiVisit') => {
    const best = { case: 'bestDay' as const, value: { peakDayVisitorCount: 9n } }
    const first = { case: 'firstAiVisit' as const, value: { visitorCount: 9n } }
    return wrote({ case: 'milestone', value: { milestone: of === 'bestDay' ? best : first } })
  }
  // The server leaves out what a burst's visitors didn't report: here, their system's version.
  const SETUP = {
    hostname: 'a.dev',
    browser: 'Chrome',
    browserVersion: '126.0',
    os: 'Linux',
    screenSize: '800x600',
    timeZone: 'UTC',
  }
  const burst = (setup: object, start?: string, end?: string) =>
    wrote({ case: 'burst', value: { newVisitorCount: 9n, ...setup } }, start, end, Origin.BURST)

  const asked = (href = '') => readFilterQueryParams(href.slice(href.indexOf('?')))
  // Each event an address asks for, with its filters.
  const conditions = (href?: string) =>
    asked(href).eventFilters.flatMap(({ kind, filters }) =>
      filters.map(filter => {
        const { property, operator } = filter
        if (filter.kind === 'presence') return [kind, property, operator]
        return [kind, property, operator, filter.kind === 'single' ? filter.value : 'values' in filter && filter.values]
      }),
    )
  const windowOf = (href?: string) => {
    const { from, to } = asked(href).timeRange ?? {}
    return [from?.toISOString(), to?.toISOString()]
  }

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-03-25T15:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['a site', fromSite(), [['page_view', '$referrerDomain', EQUALS, 'x.dev']]],
    ['a page', pageOf('/pricing'), [['page_view', '$pathname', IN, ['/pricing', '/pricing/']]]],
    ['a page with a slash after it', pageOf('/pricing/'), [['page_view', '$pathname', IN, ['/pricing', '/pricing/']]]],
    ['the home page', pageOf('/'), [['page_view', '$pathname', IN, ['/']]]],
    ['AI assistants', milestone('firstAiVisit'), [['page_view', '$channel', EQUALS, 'AI Assistants']]],
  ])('both ask for the page views of %s', (_, note, filters) => {
    const { events, insights } = noteLinks(note, 'UTC')
    expect(conditions(events?.href)).toEqual(filters)
    expect(conditions(insights)).toEqual(filters)
    // As pug counts them: cookieless visitors too, and no bots.
    expect(asked(insights).includeCookieless).toBe(true)
    expect(asked(insights).eventFilters[0].aggregation).toBe(AggregationType.UNIQUE_USERS)
    expect(events?.includeBots).toBe(false)
  })

  it("asks for all of a burst's setup, what its visitors left out included, until half an hour past the last arrival", () => {
    const { events, insights } = noteLinks(burst(SETUP), 'UTC')
    expect(conditions(events?.href)).toEqual([
      ['page_view', '$hostname', EQUALS, 'a.dev'],
      ['page_view', '$browser', EQUALS, 'Chrome'],
      ['page_view', '$browserVersion', EQUALS, '126.0'],
      ['page_view', '$os', EQUALS, 'Linux'],
      ['page_view', '$osVersion', IS_NOT_SET],
      ['page_view', '$screenSize', EQUALS, '800x600'],
      ['page_view', '$timezone', EQUALS, 'UTC'],
    ])
    expect(windowOf(events?.href)).toEqual(['2026-03-04T09:00:00.000Z', '2026-03-04T22:00:00.000Z'])
    expect(asked(insights).granularity).toBe(Granularity.HOUR)
    expect(windowOf(insights)).toEqual(['2026-02-25T09:00:00.000Z', '2026-03-05T21:59:59.999Z'])
  })

  // Any other note ends as the time after it begins, so one that ends at midnight is over a moment before.
  it('counts a burst up to its last arrival, at midnight too', () => {
    const { events } = noteLinks(burst(SETUP, '2026-03-04T23:10:00Z', '2026-03-05T00:00:00Z'), 'UTC')
    expect(windowOf(events?.href)).toEqual(['2026-03-04T23:10:00.000Z', '2026-03-05T00:30:00.000Z'])
  })

  // New York's clocks go back at 06:00 UTC that day: it is half past one there at 05:30, and again at 06:30.
  it('charts a burst in the hour that comes twice', () => {
    vi.setSystemTime(new Date('2026-11-01T06:30:00Z'))
    const now = burst(SETUP, '2026-11-01T06:05:00Z', '2026-11-01T06:20:00Z')
    const { insights } = noteLinks(now, 'America/New_York')
    expect(windowOf(insights)).toEqual(['2026-10-25T06:00:00.000Z', '2026-11-01T06:59:59.999Z'])
  })

  it("lists the note's own time, and charts the days from 28 before it to today", () => {
    const { events, insights } = noteLinks(fromSite(), 'UTC')
    expect(windowOf(events?.href)).toEqual(['2026-03-04T09:00:00.000Z', '2026-03-04T21:30:00.000Z'])
    expect(asked(insights).granularity).toBe(Granularity.DAY)
    expect(windowOf(insights)).toEqual(['2026-02-04T00:00:00.000Z', '2026-03-25T23:59:59.999Z'])
  })

  describe('to new content', () => {
    // The app's own events name it, each app's by names of its own.
    it('both ask for every event with its id that an app sent', () => {
      const { events, insights } = noteLinks(film(), 'UTC')
      for (const href of [events?.href, insights]) {
        const { eventFilters, propFilters } = asked(href)
        expect(eventFilters).toEqual([])
        expect(propFilters).toMatchObject([
          { property: 'content_id', source: PropertySource.CUSTOM, operator: EQUALS, value: '73104' },
          {
            property: '$platform',
            source: PropertySource.AUTO,
            operator: IN,
            values: ['android', 'fuchsia', 'ios', 'linux', 'macos', 'windows'],
          },
        ])
      }
      expect(events?.includeBots).toBe(false)
    })

    it('rank those events by the visitors of its busiest day, and list all of its own time', () => {
      const { events, insights } = noteLinks(film(), 'UTC')
      const { insightType, topK, includeCookieless } = asked(insights)
      expect(insightType).toBe(TOP_K)
      expect(topK).toMatchObject({ dimension: TopKQuery_Dimension.EVENT_KIND, metric: AggregationType.UNIQUE_USERS })
      // As pug counts them.
      expect(includeCookieless).toBe(true)
      expect(windowOf(insights)).toEqual(['2026-03-04T00:00:00.000Z', '2026-03-04T23:59:59.999Z'])
      expect(windowOf(events?.href)).toEqual(['2026-03-04T08:30:00.000Z', '2026-03-05T21:30:00.000Z'])
    })

    // New York's clocks go forward on March 8, a day of 23 hours.
    it("have that day on the project's calendar", () => {
      const day = film({ peakDayStartTime: timestampFromDate(new Date('2026-03-08T05:00:00Z')) })
      const { insights } = noteLinks(day, 'America/New_York')
      expect(windowOf(insights)).toEqual(['2026-03-08T05:00:00.000Z', '2026-03-09T03:59:59.999Z'])
    })

    it('go by an id of any length that the server never cuts', () => {
      const { insights } = noteLinks(film({ contentId: 'a'.repeat(99) }), 'UTC')
      expect(asked(insights).propFilters).toMatchObject([{ value: 'a'.repeat(99) }, {}])
    })
  })

  it("lists a new page's views from the first, which can be days before the note starts", () => {
    const firstViewTime = timestampFromDate(new Date('2026-03-01T18:00:00Z'))
    const launch = wrote({ case: 'pageLaunch', value: { path: '/pricing', visitorCount: 9n, firstViewTime } })
    const { events, insights } = noteLinks(launch, 'UTC')
    expect(windowOf(events?.href)).toEqual(['2026-03-01T18:00:00.000Z', '2026-03-04T21:30:00.000Z'])
    expect(windowOf(insights)).toEqual(['2026-02-04T00:00:00.000Z', '2026-03-25T23:59:59.999Z'])
  })

  it("charts an app's people by version, on each system the note's one is out on", () => {
    const note = appReleaseNote('2.4.0', { android: [214, 1840], ios: [40, 320] }, { start: '2026-03-04T09:00:00Z' })
    const { events, insights } = noteLinks(note, 'UTC')
    expect(conditions(insights)).toEqual([['screen_view', '$platform', IN, ['android', 'ios']]])
    expect(asked(insights).eventFilters[0].aggregation).toBe(AggregationType.UNIQUE_USERS)
    expect(asked(insights)).toMatchObject({
      insightType: TRENDS,
      breakdowns: ['$appVersion'],
      includeCookieless: true,
      granularity: Granularity.DAY,
    })
    expect(windowOf(insights)).toEqual(['2026-02-04T00:00:00.000Z', '2026-03-25T23:59:59.999Z'])
    // pug counted people by everything they did, which is more than screens.
    expect(events).toBeUndefined()
  })

  it('charts no further than 28 days after it', () => {
    const { insights } = noteLinks(fromSite('2026-01-05T09:00:00Z', '2026-01-06T09:00:00Z'), 'UTC')
    expect(windowOf(insights)).toEqual(['2025-12-08T00:00:00.000Z', '2026-02-03T23:59:59.999Z'])
  })

  // New York's midnight is at 05:00 UTC until the clocks go forward on March 8, and at 04:00 from then on.
  it("counts whole days on the project's calendar", () => {
    const { events, insights } = noteLinks(fromSite('2026-03-20T04:00:00Z', '2026-03-21T04:00:00Z'), 'America/New_York')
    expect(windowOf(insights)).toEqual(['2026-02-20T05:00:00.000Z', '2026-03-26T03:59:59.999Z'])
    // It ends with its day, or the Events page's dates would name the next one too.
    expect(windowOf(events?.href)).toEqual(['2026-03-20T04:00:00.000Z', '2026-03-21T03:59:59.999Z'])
  })

  it.each([
    ['a path the server may have cut', pageOf(`/${'a'.repeat(99)}`)],
    ['a site it has no name for', fromSite(undefined, undefined, '')],
    ['a burst on a site whose name the server refused', burst({ ...SETUP, hostname: undefined })],
    ['new content whose id the server may have cut', film({ contentId: 'a'.repeat(100) })],
    ['new content without its id', film({ contentId: '' })],
    ['new content without the property of its id', film({ idProperty: '' })],
    ['new content without its day', film({ peakDayStartTime: undefined })],
    ['a best day', milestone('bestDay')],
    ['a drop', wrote({ case: 'trafficGap', value: { usualDailyVisitorCount: 9n } })],
    ['a cookieless shift', wrote({ case: 'cookielessShift', value: { visitorCount: 9n } })],
    ["a site's new version", siteReleaseNote('app.example.com')],
    ['an app on no system', appReleaseNote('2.4.0', {})],
    ["a person's note", wrote({ case: undefined }, undefined, undefined, Origin.PERSON)],
  ])('are missing for %s', (_, note) => expect(noteLinks(note, 'UTC')).toEqual({}))
})

describe('withWeekBefore', () => {
  // New York's midnight is at 04:00 UTC from March 8 to November 1, and at 05:00 otherwise.
  it.each([
    [
      'from the middle of a day',
      '2026-11-03T20:00:00Z',
      '2026-11-10T20:00:00Z',
      '2026-10-27T04:00:00Z',
      '2026-11-11T04:59:59.999Z',
    ],
    [
      'to the end of a day, without the next',
      '2026-11-03T05:00:00Z',
      '2026-11-05T05:00:00Z',
      '2026-10-27T04:00:00Z',
      '2026-11-05T04:59:59.999Z',
    ],
    // 168 hours before it is an evening.
    [
      'from a midnight just after the clocks went forward',
      '2026-03-10T04:00:00Z',
      '2026-03-12T04:00:00Z',
      '2026-03-03T05:00:00Z',
      '2026-03-12T03:59:59.999Z',
    ],
  ])('has whole days, seven of them before a span %s', (_name, from, to, first, last) => {
    const window = withWeekBefore({ from: new Date(from), to: new Date(to) }, 'America/New_York')
    expect([window.from, window.to]).toEqual([new Date(first), new Date(last)])
  })
})
