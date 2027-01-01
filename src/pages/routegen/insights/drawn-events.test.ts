import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  type RetentionCohortSchema,
  RetentionMeasure,
  type RetentionResultSchema,
  UserFlowNode_Role,
  type UserFlowQuerySchema,
  type UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { answerWith, periodFrom } from '@/test/new-and-lost-answers'
import { drawnEvents, usualEvents } from './drawn-events'
import { isUnknownCase } from './helpers'

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
type Result = MessageInitShape<typeof QueryResponseSchema>['result']

const drawn = (spec: Spec, result: Result) =>
  drawnEvents(create(InsightQuerySpecSchema, spec), create(QueryResponseSchema, { result }).result)
const events = (...kinds: string[]) => kinds.map(kind => ({ event: { kind } }))
const point = { value: 3 }

describe('the events that a trend has something of', () => {
  const two = { insightType: InsightType.TRENDS, events: events('purchase', 'wishlist_added') }
  const line = (eventKind: string, values: number[], total?: number) => ({
    eventKind,
    points: values.map(value => ({ value })),
    total,
  })

  // The server gives each of several events a line, of zeros where only the others have something.
  it.each<[string, ReturnType<typeof line>[], string[]]>([
    ['one that never came in', [line('purchase', [4, 0, 2]), line('wishlist_added', [0, 0, 0])], ['purchase']],
    [
      'one that came in on the last day',
      [line('purchase', [4, 0, 2]), line('wishlist_added', [0, 0, 1])],
      ['purchase', 'wishlist_added'],
    ],
    [
      'one with nothing but refunds',
      [line('purchase', [40, 25]), line('wishlist_added', [0, -4])],
      ['purchase', 'wishlist_added'],
    ],
    [
      'one that never came in, split by country',
      [
        line('purchase', [1, 1]),
        line('purchase', [0, 1]),
        line('wishlist_added', [0, 0]),
        line('wishlist_added', [0, 0]),
      ],
      ['purchase'],
    ],
    // One order a day doesn't vary within any day, and all of them do.
    ['how much amounts vary', [line('purchase', [0, 0, 0], 17.6), line('wishlist_added', [0, 0, 0], 0)], ['purchase']],
    ['neither', [], []],
  ])('are those with a value in their lines: %s', (_, series, names) => {
    expect(drawn(two, { case: 'trends', value: { series } })).toEqual(names)
  })

  // By itself an event has lines only once it is in, whatever its amounts.
  it('are the one it is about, where it is alone', () => {
    const one = { insightType: InsightType.TRENDS, events: events('wishlist_added') }
    const nestedTotals = [{ breakdownValues: ['DE'], total: 3 }]
    expect(drawn(one, { case: 'trends', value: { nestedTotals } })).toEqual(['wishlist_added'])
    expect(drawn(one, { case: 'trends', value: { series: [line('wishlist_added', [0, 0])] } })).toEqual([
      'wishlist_added',
    ])

    const visits = { insightType: InsightType.TRENDS, session: { scope: { kind: 'wishlist_added' } } }
    expect(drawn(visits, { case: 'trends', value: { series: [{ points: [point] }] } })).toEqual(['wishlist_added'])
    expect(drawn(visits, { case: 'trends', value: {} })).toEqual([])
  })
})

describe('the events that a funnel has something of', () => {
  const spec = { insightType: InsightType.FUNNEL, events: events('page_view', 'wishlist_added', 'purchase') }

  it('are the steps that somebody got to, in any part of it', () => {
    const steps = (...totals: number[]) => totals.map((total, i) => ({ eventKind: spec.events[i].event.kind, total }))
    const series = [{ steps: steps(9, 0, 0) }, { steps: steps(4, 2, 0) }]
    expect(drawn(spec, { case: 'funnel', value: { series } })).toEqual(['page_view', 'wishlist_added'])
  })

  // Without an ID they count for nothing, and still they came in.
  it('are those with events, where it counts once per property', () => {
    const stepEvents = [{ eventCount: 9n }, { eventCount: 4n, skippedEventCount: 4n }, {}]
    const value = { series: [], sameProperties: ['wishlistId'], stepEvents }
    expect(drawn(spec, { case: 'funnel', value })).toEqual(['page_view', 'wishlist_added'])
  })
})

describe('the events that a retention has something of', () => {
  type Cohort = MessageInitShape<typeof RetentionCohortSchema>
  const spec = {
    insightType: InsightType.RETENTION,
    events: events('signup', 'wishlist_added'),
    retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
    retentionSpend: { event: { kind: 'ad_spend' } },
  }
  it.each<[string, Cohort[], string[]]>([
    ['nobody', [], []],
    ['people who never came back', [{ cohortSize: 5, points: [{ value: 0 }] }], ['signup']],
    ['some who came back', [{ cohortSize: 5, points: [{ value: 0 }, point] }], ['signup', 'wishlist_added']],
    ['nothing paid yet', [{ cohortSize: 5, values: [0, 0] }], ['signup']],
    ['a refund', [{ cohortSize: 5, values: [0, -4] }], ['signup', 'wishlist_added']],
    ['something to divide by', [{ cohortSize: 5, values: [0], spend: 12.5 }], ['signup', 'ad_spend']],
    [
      'some who paid nothing',
      [{ cohortSize: 5, values: [0], convertedPersonCounts: [2n] }],
      ['signup', 'wishlist_added'],
    ],
    ['nobody who paid', [{ cohortSize: 5, values: [0], convertedPersonCounts: [0n] }], ['signup']],
  ])('are told by its rows: %s', (_, cohorts, names) => {
    expect(drawn(spec, { case: 'retention', value: { series: [{ cohorts }] } })).toEqual(names)
  })

  // They add nothing to the rows, and the chart says how many there were.
  it.each<[string, MessageInitShape<typeof RetentionResultSchema>, string[]]>([
    ['events without a number', { skippedEventCount: 4n }, ['wishlist_added']],
    ['amounts of 0', { currencyCodes: ['EUR'] }, ['wishlist_added']],
    ['spend without a number', { skippedSpendEventCount: 2n }, ['ad_spend']],
  ])('are told by what it left out too: %s', (_, value, names) => {
    expect(drawn(spec, { case: 'retention', value })).toEqual(names)
  })
})

describe('the events that the paths of an event have something of', () => {
  const [after, before, scope] = ['signup', 'wishlist_added', 'page_view'].map(kind => ({ kind }))
  const picked = { id: '0', role: UserFlowNode_Role.PICKED }
  const step = { id: '1', depth: 1 }

  type Asked = MessageInitShape<typeof UserFlowQuerySchema>
  type Answered = MessageInitShape<typeof UserFlowResultSchema>
  it.each<[string, Asked, Answered, string[]]>([
    ['nobody', { after, scope }, { total: 0n }, []],
    // Nobody went on from it, so there is no link.
    ['people who did nothing after it', { after, scope }, { total: 5n, nodes: [picked] }, ['signup']],
    ['people who went on', { after, scope }, { total: 5n, nodes: [picked, step] }, ['signup', 'page_view']],
    ['what led to it', { before }, { total: 5n, nodes: [step, picked] }, ['wishlist_added']],
    ['nobody who got there', { after, before }, { total: 5n, arrived: 0n }, ['signup']],
    // Also where the chart shows the others.
    [
      'some who got there',
      { after, before, didNotArrive: true },
      { total: 5n, arrived: 2n },
      ['signup', 'wishlist_added'],
    ],
  ])('are told by its people: %s', (_, userFlow, value, names) => {
    expect(drawn({ insightType: InsightType.USER_FLOW, userFlow }, { case: 'userFlow', value })).toEqual(names)
  })
})

describe('the event that any other chart has something of', () => {
  const kind = 'wishlist_added'
  const scope = { kind }
  const weeks = (...counts: Parameters<typeof periodFrom>[1][]) =>
    answerWith(
      Granularity.WEEK,
      counts.map((each, i) => periodFrom(`2026-12-${13 + 7 * i}`, each)),
    )
  it.each<[string, Spec, Result, Result]>([
    [
      'a ranking',
      { insightType: InsightType.TOP_K, topK: { scope } },
      { case: 'topK', value: { rows: [{ dimensionValue: 'a', value: 2 }] } },
      { case: 'topK', value: {} },
    ],
    [
      'a map',
      { insightType: InsightType.MAP, map: { scope } },
      { case: 'topK', value: { rows: [{ dimensionValue: 'DE', value: 2 }] } },
      { case: 'topK', value: {} },
    ],
    [
      'a user flow',
      { insightType: InsightType.USER_FLOW, userFlow: { scope } },
      { case: 'userFlow', value: { nodes: [{ id: '0:wishlist_added', value: 2n, ended: 2n }], total: 2n } },
      { case: 'userFlow', value: {} },
    ],
    [
      'how often',
      { insightType: InsightType.HOW_OFTEN, events: events(kind) },
      { case: 'howOften', value: { ranges: [{ personCount: 2n }] } },
      { case: 'howOften', value: {} },
    ],
    // Whoever is lost in its first week did it before that.
    [
      'new and lost',
      { insightType: InsightType.NEW_AND_LOST, events: events(kind) },
      { case: 'newAndLost', value: weeks([0, 0, 0, 2], [0, 0, 0]) },
      { case: 'newAndLost', value: weeks([0, 0, 0, 0], [0, 0, 0]) },
    ],
    [
      'the hours of a week',
      { insightType: InsightType.WEEKDAY_HOUR, events: events(kind) },
      {
        case: 'weekdayHour',
        value: {
          hours: [
            { value: 0, hourCount: 4 },
            { value: 2, hourCount: 4 },
          ],
        },
      },
      { case: 'weekdayHour', value: { hours: [{ value: 0, hourCount: 4 }] } },
    ],
  ])('is all it is about, or none: %s', (_, spec, some, none) => {
    expect(drawn(spec, some)).toEqual([kind])
    expect(drawn(spec, none)).toEqual([])
  })

  // A kind that the list lacks would count as one that has them all.
  const answers = QueryResponseSchema.oneofs[0].fields.map(({ localName }) => localName)
  it.each(answers.filter(name => !isUnknownCase(name)))('is none in an empty answer that the app draws: %s', name => {
    const nothing = { case: name, value: {} } as Result
    expect(drawn({ insightType: InsightType.TRENDS, events: events(kind) }, nothing)).toEqual([])
  })

  it('is none without an answer, and all it is about in one of a kind that this app does not know', () => {
    expect(drawnEvents(undefined, { case: undefined })).toEqual([])
    expect(drawn({ insightType: InsightType.TRENDS, events: events(kind) }, undefined)).toEqual([kind])
  })
})

// The server gives a range to a line, and only from its first number on.
describe('the events that a usual range says were in before', () => {
  const kind = 'wishlist_added'
  const ranged: Result = { case: 'trends', value: { usualRange: { points: [{ low: 2, high: 4 }] } } }
  const before = (spec: Spec, result: Result) =>
    usualEvents(create(InsightQuerySpecSchema, spec), create(QueryResponseSchema, { result }).result)

  it.each<[string, Spec, Result, string[]]>([
    ['the one that a chart is about', { events: events(kind) }, ranged, [kind]],
    ['the one that sessions are of', { session: { scope: { kind } } }, ranged, [kind]],
    [
      "none of a formula's, which don't say which it was",
      { events: events('purchase', kind), formulas: [{ expression: 'A + B' }] },
      ranged,
      [],
    ],
    ['none without a range', { events: events(kind) }, { case: 'trends', value: { usualRange: {} } }, []],
    ['none of an older server', { events: events(kind) }, { case: 'trends', value: {} }, []],
  ])('are %s', (_, spec, result, names) => {
    expect(before(spec, result)).toEqual(names)
  })

  it('are not in the answer for that', () => {
    expect(drawn({ insightType: InsightType.TRENDS, events: events(kind) }, ranged)).toEqual([])
  })
})
