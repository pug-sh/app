import { create, fromJsonString, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  BreakdownSchema,
  EventQuerySchema,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  RetentionJoin,
  RetentionMeasure,
  SessionMetric,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { linkOf, questionBytes, questionLink } from '@/test/question-link'
import cases from './link-cases.json'
import { openLink } from './question'

type SpecInit = MessageInitShape<typeof InsightQuerySpecSchema>

const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP, HOW_OFTEN, WEEKDAY_HOUR, NEW_AND_LOST } = InsightType
const { SEGMENTATION, SESSION_STATS, USUAL_RANGE } = InsightType
const { AND, OR } = LogicalOperator

const at = (iso: string) => timestampFromDate(new Date(iso))
const DECEMBER = { from: at('2026-12-01T00:00:00Z'), to: at('2026-12-30T01:30:00Z') }
type Asked = { timeRange?: typeof DECEMBER; granularity?: Granularity; timezone?: string }
const asking = (spec: SpecInit, more: Asked = {}) => ({
  spec,
  timeRange: DECEMBER,
  granularity: Granularity.DAY,
  ...more,
})
const BY_MINUTE = {
  timeRange: { from: at('2026-12-29T20:00:00Z'), to: at('2026-12-29T22:00:00Z') },
  granularity: Granularity.MINUTE,
}

const signup = { event: { kind: 'signup' } }
const purchase = { event: { kind: 'purchase' } }
const anyEvent = { event: { kind: '' } }
const is = (property: string, value: string) => ({
  property,
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value,
})
const manyFilters = (n: number) => Array.from({ length: n }, (_, i) => is(`p${i}`, 'v'))
const byProperty = { dimension: TopKQuery_Dimension.PROPERTY, property: '$os', scope: { kind: 'signup' } }
const WEEK = { seconds: 604_800n }

describe('openLink', () => {
  // The same file is in pug, whose server makes these links: internal/app/server/rpc/shared/insights/testdata.
  it.each(cases)('reads what the server packed: $name', ({ question, q }) => {
    expect(questionLink(fromJsonString(QueryRequestSchema, JSON.stringify(question)))).toBe(`#q=${q}`)
    expect(openLink(`#q=${q}`)).toEqual({ search: expect.stringContaining('xf=1') })
  })

  it.each<[string, SpecInit]>([
    [
      'two groups of filters that both have to match',
      {
        insightType: TRENDS,
        events: [signup],
        filterGroups: [{ filters: [is('$os', 'iOS')] }, { filters: [is('$country', 'DE')] }],
      },
    ],
    [
      'an OR that joins nothing',
      {
        insightType: TRENDS,
        events: [signup],
        filterGroups: [{ operator: OR, filters: [is('$os', 'iOS')] }],
        filterGroupsOperator: OR,
      },
    ],
    [
      'as many filters as a group takes',
      { insightType: TRENDS, events: [signup], filterGroups: [{ filters: manyFilters(50) }] },
    ],
    ['a ranking without a length', { insightType: TOP_K, topK: { ...byProperty, metric: AggregationType.TOTAL } }],
    ['a ranking without a measure', { insightType: TOP_K, topK: { ...byProperty, limit: 5 } }],
    ['a ranking without the rest', { insightType: TOP_K, topK: { ...byProperty, omitOthers: true } }],
    [
      'a ranking of what only filters pick',
      {
        insightType: TOP_K,
        topK: { dimension: TopKQuery_Dimension.PROPERTY, property: '$os', scope: { filters: [is('$country', 'DE')] } },
      },
    ],
    [
      'a flow of what only filters pick',
      {
        insightType: USER_FLOW,
        userFlow: { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, scope: { filters: [is('$os', 'iOS')] } },
      },
    ],
    [
      'many filters on the event of a ranking, and many on the chart',
      {
        insightType: TOP_K,
        topK: { ...byProperty, scope: { kind: 'signup', filters: manyFilters(30) } },
        filterGroups: [{ filters: manyFilters(30) }],
      },
    ],
    [
      'a ranking by total that names a property',
      { insightType: TOP_K, topK: { ...byProperty, metric: AggregationType.TOTAL, metricProperty: 'amount' } },
    ],
    ['a flow with nothing chosen', { insightType: USER_FLOW, userFlow: {} }],
    [
      'a flow with its usual sizes written out',
      { insightType: USER_FLOW, userFlow: { maxHops: 5, maxNodes: 7, maxLinks: 250 } },
    ],
    ['what people did after an event', { insightType: USER_FLOW, userFlow: { after: signup.event } }],
    [
      'what people did after an event, of any event',
      { insightType: USER_FLOW, userFlow: { after: signup.event, scope: {} } },
    ],
    [
      'the same with its usual sizes written out',
      { insightType: USER_FLOW, userFlow: { after: signup.event, maxHops: 4, maxNodes: 7, maxLinks: 250 } },
    ],
    [
      'what led to any event by some filters',
      {
        insightType: USER_FLOW,
        userFlow: { before: { filters: [is('$pathname', '/pricing')] }, scope: { filters: [is('$os', 'iOS')] } },
        filterGroups: [{ filters: [is('$country', 'DE')] }],
      },
    ],
    [
      'what people did instead of getting from one event to another',
      {
        insightType: USER_FLOW,
        userFlow: {
          after: signup.event,
          before: { ...purchase.event, filters: [is('plan', 'pro')] },
          within: WEEK,
          leaveOut: ['app_open', 'scroll'],
          didNotArrive: true,
          maxHops: 8,
        },
      },
    ],
    [
      'the sessions with one event',
      { insightType: TRENDS, session: { metric: SessionMetric.BOUNCE_RATE, scope: { kind: 'page_view' } } },
    ],
    ['all sessions', { insightType: TRENDS, session: { metric: SessionMetric.SESSIONS } }],
    [
      'a funnel whose steps have measures it ignores',
      {
        insightType: FUNNEL,
        events: [
          { ...signup, aggregation: AggregationType.UNIQUE_USERS },
          { ...purchase, aggregation: AggregationType.PERCENTILE, aggregationProperty: 'amount', percentile: 95 },
        ],
      },
    ],
    [
      'a funnel by its first step, with the number of that written out',
      { insightType: FUNNEL, events: [signup, purchase], breakdowns: [{ property: 'plan' }], breakdownStep: 1 },
    ],
    [
      'a retention whose events have measures it ignores',
      {
        insightType: RETENTION,
        retentionMeasure: RetentionMeasure.CAME_BACK,
        events: [
          { ...signup, aggregation: AggregationType.TOTAL },
          { event: { kind: 'login' }, aggregation: AggregationType.UNIQUE_USERS },
        ],
      },
    ],
    [
      'a percentile',
      {
        insightType: TRENDS,
        events: [{ ...signup, aggregation: AggregationType.PERCENTILE, aggregationProperty: 'ms', percentile: 95 }],
      },
    ],
    [
      'a total that names a property',
      {
        insightType: TRENDS,
        events: [{ ...signup, aggregation: AggregationType.TOTAL, aggregationProperty: 'amount' }],
      },
    ],
    [
      'a hundred values of a split',
      { insightType: TRENDS, events: [signup], breakdowns: [{ property: '$os' }], breakdownLimit: 100 },
    ],
    [
      'how many of the new people have bought something',
      {
        insightType: RETENTION,
        retentionMeasure: RetentionMeasure.PER_PERSON,
        // The server reads no measure of the event that people join with.
        events: [signup, purchase].map(event => ({ ...event, aggregation: AggregationType.UNIQUE_USERS })),
      },
    ],
    [
      'people who joined on the dates of the chart',
      { insightType: RETENTION, retentionJoin: RetentionJoin.FIRST_IN_RANGE, events: [signup] },
    ],
    ['bots too', { insightType: TRENDS, events: [signup], includeBots: true }],
    ['one event beside all of them', { insightType: TRENDS, events: [signup, anyEvent] }],
    ['any event by some filters', { insightType: TRENDS, events: [{ event: { filters: [is('$os', 'iOS')] } }] }],
    ['the hours of a week for any event', { insightType: WEEKDAY_HOUR, events: [{ ...anyEvent, combineKinds: true }] }],
    ['who is new and who is lost', { insightType: NEW_AND_LOST, events: [signup] }],
    ['who is new and who is lost of everybody', { insightType: NEW_AND_LOST, events: [anyEvent] }],
    [
      'events of one kind that are to be one line for all kinds',
      { insightType: TRENDS, events: [{ ...signup, combineKinds: true }] },
    ],
    [
      'a funnel whose steps are to be one line for all kinds',
      { insightType: FUNNEL, events: [signup, purchase].map(event => ({ ...event, combineKinds: true })) },
    ],
  ])('opens a question however it is written: %s', (_name, spec) => {
    expect(openLink(questionLink(asking(spec)))).toEqual({ search: expect.any(String) })
  })

  it('opens a funnel over time by its own bars, and without the times it draws none of', () => {
    const overTime = { insightType: FUNNEL, events: [signup, purchase], includePoints: true }
    const byWeek = openLink(questionLink(asking(overTime, { granularity: Granularity.WEEK })))
    expect(new URLSearchParams(byWeek.search).get('gr')).toBe(String(Granularity.WEEK))
    expect(byWeek).not.toEqual(openLink(questionLink(asking(overTime))))
    const timed = openLink(questionLink(asking({ ...overTime, includeStepTiming: true })))
    expect(new URLSearchParams(timed.search).get('fo')).toBe('1')
  })

  // The server counts all of them then, with a line for each kind.
  it('opens a trend that names no event as one of any event', () => {
    const named = openLink(questionLink(asking({ insightType: TRENDS, events: [anyEvent] })))
    expect(named).toEqual({ search: expect.any(String) })
    expect(openLink(questionLink(asking({ insightType: TRENDS })))).toEqual(named)
  })

  // An address has milliseconds.
  it('opens dates that are finer than an address can say', () => {
    const timeRange = { ...DECEMBER, to: { ...DECEMBER.to, nanos: 123_456_789 } }
    const { search = '' } = openLink(questionLink(asking({ insightType: TRENDS, events: [signup] }, { timeRange })))
    expect(Number(new URLSearchParams(search).get('tt'))).toBe(Date.parse('2026-12-30T01:30:00.123Z'))
  })

  it.each<[string, SpecInit]>([
    ['a funnel', { insightType: FUNNEL, events: [signup, purchase] }],
    ['a flow', { insightType: USER_FLOW, userFlow: {} }],
    ['a ranking', { insightType: TOP_K, topK: byProperty }],
    ['a map', { insightType: MAP, map: { scope: { kind: 'signup' } } }],
    ['how often', { insightType: HOW_OFTEN, events: [signup] }],
    ['the hours of a week', { insightType: WEEKDAY_HOUR, events: [signup] }],
  ])('opens a chart without bars whatever their size: %s', (_name, spec) => {
    expect(openLink(questionLink(asking(spec, BY_MINUTE)))).toEqual({ search: expect.any(String) })
  })

  it.each<[string, SpecInit]>([
    [
      'two filters',
      {
        insightType: TRENDS,
        events: [signup],
        filterGroups: [{ operator: OR, filters: [is('$os', 'iOS'), is('$country', 'DE')] }],
      },
    ],
    [
      'two groups of filters',
      {
        insightType: TRENDS,
        events: [signup],
        filterGroups: [{ filters: [is('$os', 'iOS')] }, { filters: [is('$country', 'DE')] }],
        filterGroupsOperator: OR,
      },
    ],
  ])('opens nothing for events that match either of %s', (_name, spec) => {
    expect(openLink(questionLink(asking(spec)))).toEqual({ refusal: 'either_or' })
  })

  it.each<[string, SpecInit, Asked?]>([
    ['one number', { insightType: SEGMENTATION, events: [signup] }],
    [
      'several figures of sessions',
      { insightType: SESSION_STATS, session: { metrics: [SessionMetric.SESSIONS, SessionMetric.BOUNCE_RATE] } },
    ],
    ['a usual range', { insightType: USUAL_RANGE, events: [signup] }],
    ['how often anything happened', { insightType: HOW_OFTEN, events: [anyEvent] }],
    ['a funnel with any event as a step', { insightType: FUNNEL, events: [signup, anyEvent] }],
    [
      'the pages visits began on',
      {
        insightType: TRENDS,
        session: { metric: SessionMetric.ENTRY },
        breakdowns: [{ property: '$pathname' }],
        breakdownLimit: 25,
      },
    ],
    ['fewer events at a step of a flow', { insightType: USER_FLOW, userFlow: { maxNodes: 5 } }],
    ['fewer links of a flow', { insightType: USER_FLOW, userFlow: { maxLinks: 50 } }],
    // As many as a visit's start had before.
    ['more events at a step of a flow', { insightType: USER_FLOW, userFlow: { maxNodes: 20 } }],
    ['more events at a step after one', { insightType: USER_FLOW, userFlow: { after: signup.event, maxNodes: 20 } }],
    [
      'more filters than one group takes',
      {
        insightType: TRENDS,
        events: [signup],
        filterGroups: [
          { operator: AND, filters: manyFilters(30) },
          { operator: AND, filters: manyFilters(21) },
        ],
      },
    ],
    // Insights always shows the bots a crawler's events come from, where the server found none.
    ['crawlers without bots', { insightType: TRENDS, events: [{ event: { kind: 'crawler_request' } }] }],
    ['bars by the minute', { insightType: TRENDS, events: [signup] }, BY_MINUTE],
    // The server refuses these as well, but a later one may not.
    ['a month by the hour', { insightType: TRENDS, events: [signup] }, { granularity: Granularity.HOUR }],
    ['how often for two events', { insightType: HOW_OFTEN, events: [signup, purchase] }],
    ['who is lost of two events', { insightType: NEW_AND_LOST, events: [signup, purchase] }],
    // Its page has days at least.
    [
      'who is lost by the hour',
      { insightType: NEW_AND_LOST, events: [signup] },
      { ...BY_MINUTE, granularity: Granularity.HOUR },
    ],
    ['the hours of a week for no event', { insightType: WEEKDAY_HOUR }],
    ['the hours of a week for two events', { insightType: WEEKDAY_HOUR, events: [signup, purchase] }],
    [
      'the hours of a week by system',
      { insightType: WEEKDAY_HOUR, events: [signup], breakdowns: [{ property: '$os' }], breakdownLimit: 25 },
    ],
    [
      'a sum by the hours of a week',
      {
        insightType: WEEKDAY_HOUR,
        events: [{ ...purchase, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
      },
    ],
    [
      'an average by country, then by city',
      {
        insightType: TRENDS,
        events: [{ ...purchase, aggregation: AggregationType.AVG, aggregationProperty: 'amount' }],
        breakdowns: [{ property: '$country' }, { property: '$city' }],
        breakdownLimit: 25,
        nestBreakdowns: true,
      },
    ],
    [
      'an average that each new person adds up to',
      {
        insightType: RETENTION,
        retentionMeasure: RetentionMeasure.PER_PERSON,
        events: [signup, { ...purchase, aggregation: AggregationType.AVG, aggregationProperty: 'amount' }],
      },
    ],
    ['the dates of another zone', { insightType: TRENDS, events: [signup] }, { timezone: 'Asia/Tokyo' }],
  ])('opens nothing where Insights would draw other numbers: %s', (_name, spec, more) => {
    expect(openLink(questionLink(asking(spec, more)))).toEqual({ refusal: 'not_drawn' })
  })
})

// A server newer than the page can ask for what the page knows nothing of, and would leave out without a word.
describe('a link from a newer Pug', () => {
  // Field 99 of a message: a number, 1.
  const LATER = [0x98, 0x06, 0x01]
  const withLater = <T extends object>(message: T) =>
    Object.assign(message, { $unknown: [{ no: 99, wireType: 0, data: new Uint8Array([1]) }] })

  it.each<[string, () => Uint8Array]>([
    [
      'the question',
      () => new Uint8Array([...questionBytes(asking({ insightType: TRENDS, events: [signup] })), ...LATER]),
    ],
    [
      'an event',
      () => questionBytes(asking({ insightType: TRENDS, events: [withLater(create(EventQuerySchema, signup))] })),
    ],
    [
      'a split',
      () =>
        questionBytes(
          asking({
            insightType: TRENDS,
            events: [signup],
            breakdowns: [withLater(create(BreakdownSchema, { property: '$os' }))],
          }),
        ),
    ],
  ])('opens nothing for something new in %s', (_name, bytes) => {
    expect(openLink(linkOf(bytes()))).toEqual({ refusal: 'newer' })
  })

  it.each<[string, SpecInit]>([
    ['a new type of chart', { insightType: 99 as InsightType, events: [signup] }],
    [
      'a new measure of sessions',
      { insightType: SESSION_STATS, session: { metrics: [SessionMetric.SESSIONS, 99 as SessionMetric] } },
    ],
  ])('opens nothing for %s', (_name, spec) => {
    expect(openLink(questionLink(asking(spec)))).toEqual({ refusal: 'newer' })
  })
})

describe('a damaged link', () => {
  const link = `#q=${cases[0].q}`

  it.each([
    ['nothing', ''],
    ['no question', '#q='],
    ['another word', link.replace('q', 'p')],
    ['letters no link has', `${link}*`],
    ['only a sum', linkOf(new Uint8Array())],
    ['bytes that are no question', linkOf(new Uint8Array([0xff]))],
    ['a question without a chart', questionLink({ timeRange: DECEMBER, granularity: Granularity.DAY })],
    [
      'a question without dates',
      questionLink({ spec: { insightType: TRENDS, events: [signup] }, granularity: Granularity.DAY }),
    ],
  ])('opens nothing: %s', (_name, hash) => {
    expect(openLink(hash)).toEqual({ refusal: 'damaged' })
  })

  it('opens nothing wherever it is cut off', () => {
    const cut = Array.from({ length: link.length - 1 }, (_, i) => openLink(link.slice(0, i + 1)))
    expect(cut.filter(({ refusal }) => refusal !== 'damaged')).toEqual([])
  })

  // The last letter carries bits that nothing reads, so another one there can be the same link.
  it('never opens another question for a wrong letter', () => {
    const whole = openLink(link)
    const wrong = [...link]
      .map((letter, i) => link.slice(0, i) + (letter === 'A' ? 'B' : 'A') + link.slice(i + 1))
      .slice('#q='.length)
      .map(openLink)
    expect(whole.search).toBeTruthy()
    expect(wrong.slice(0, -1)).toEqual(wrong.slice(0, -1).map(() => ({ refusal: 'damaged' })))
    expect([whole, { refusal: 'damaged' }]).toContainEqual(wrong.at(-1))
  })
})
