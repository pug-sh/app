import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { ExplainRequestSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { explainableEvents, explainBlocked, explainRequest, namedEvents } from './explain-request'

const { TOTAL, UNIQUE_USERS, UNSPECIFIED, SUM, PER_USER_AVG } = AggregationType
const { MINUTE, HOUR, DAY, MONTH } = Granularity

const counting = (...aggregations: AggregationType[]) => ({
  insightType: InsightType.TRENDS,
  events: aggregations.map((aggregation, i) => ({ event: { kind: `event_${i}` }, aggregation })),
})
const spec = (init: MessageInitShape<typeof InsightQuerySpecSchema>) => create(InsightQuerySpecSchema, init)

const START = new Date('2026-11-18T00:00:00Z')
const HOUR_MS = 3_600_000
const lasting = (hours: number) => ({ from: START, to: new Date(START.getTime() + hours * HOUR_MS) })
const WRONG_KIND = 'Works on event counts and unique users'
const SESSIONS = create(InsightQuerySpecSchema, {
  insightType: InsightType.TRENDS,
  session: { metric: SessionMetric.SESSIONS },
})

describe('whether part of a chart can be explained', () => {
  it.each([
    ['how often an event happened', counting(TOTAL)],
    ['the same, from before a chart said so', counting(UNSPECIFIED)],
    ['how many people did it', counting(UNIQUE_USERS)],
    ['a count split by country', { ...counting(TOTAL), breakdowns: [{ property: '$country' }] }],
    ['two events', counting(TOTAL, UNIQUE_USERS)],
    ['a count beside a sum', counting(SUM, TOTAL)],
  ])('can: %s', (_name, init) => {
    expect(explainBlocked(spec(init), DAY, lasting(24))).toBeUndefined()
  })

  it.each([
    ['a sum', spec(counting(SUM)), WRONG_KIND],
    ['an average per user', spec(counting(PER_USER_AVG)), WRONG_KIND],
    ['a funnel', spec({ ...counting(TOTAL, TOTAL), insightType: InsightType.FUNNEL }), WRONG_KIND],
    ['a chart that has yet to load', undefined, WRONG_KIND],
    ['sessions', SESSIONS, WRONG_KIND],
  ])('says why not: %s', (_name, chart, reason) => {
    expect(explainBlocked(chart, DAY, lasting(24))).toBe(reason)
  })

  it('says why not of a saved event, as the server does', () => {
    const saved = spec({ insightType: InsightType.TRENDS, events: [{ event: { kind: SIGNED_UP_KIND } }] })
    expect(explainBlocked(saved, DAY, lasting(24))).toBe("Doesn't work on saved events yet")
    const request = explainRequest(saved, saved.events[0], DAY, lasting(24))
    expect(validator.validate(ExplainRequestSchema, request).kind).toBe('invalid')
  })

  it('names the charts of the Overview that can, on another there', () => {
    expect(explainBlocked(SESSIONS, DAY, lasting(24), { name: 'Bounce rate' })).toBe('Works on Visitors and Pageviews')
  })

  const chart = spec(counting(TOTAL))
  const sent = (granularity: Granularity, span: { from: Date; to: Date }) =>
    validator.validate(ExplainRequestSchema, explainRequest(chart, chart.events[0], granularity, span)).kind

  // The server's own caps, by the chart's granularity. The day the clocks go back is an hour longer.
  it.each([
    [MINUTE, 6, 'Pick at most 6 hours by the minute'],
    [HOUR, 14 * 24, 'Pick at most 14 days by the hour'],
    [DAY, 35 * 24 + 1, 'Pick at most 35 days'],
    [MONTH, 35 * 24 + 1, 'Pick at most 35 days'],
  ])('takes as long a span as the server does, by granularity %s', (granularity, hours, reason) => {
    const minuteMore = { from: START, to: new Date(lasting(hours).to.getTime() + 60_000) }
    expect(explainBlocked(chart, granularity, lasting(hours))).toBeUndefined()
    expect(explainBlocked(chart, granularity, minuteMore)).toBe(reason)

    expect([sent(granularity, lasting(hours)), sent(granularity, minuteMore)]).toEqual(['valid', 'invalid'])
  })

  // The point still open, on a page opened seconds after it began.
  it('takes no less than a minute, as the server does', () => {
    const minute = lasting(1 / 60)
    const less = { from: START, to: new Date(minute.to.getTime() - 1) }
    expect(explainBlocked(chart, HOUR, minute)).toBeUndefined()
    expect(explainBlocked(chart, HOUR, less)).toBe('Pick a span of at least a minute')
    expect([sent(HOUR, minute), sent(HOUR, less)]).toEqual(['valid', 'invalid'])
  })
})

describe('the events of a chart to choose from', () => {
  it('has neither the ones it sums nor the ones it hides', () => {
    const chart = spec(counting(SUM, TOTAL, UNIQUE_USERS, TOTAL))
    chart.events[1].hidden = true
    expect(explainableEvents(chart)).toEqual(chart.events.slice(2))
  })

  it('leaves out a saved one, and numbers the others as the chart does', () => {
    const kinds = ['signup', SIGNED_UP_KIND, 'signup']
    const chart = spec({ insightType: InsightType.TRENDS, events: kinds.map(kind => ({ event: { kind } })) })
    expect(namedEvents(chart).map(({ name }) => name)).toEqual(['signup', 'signup (2)'])
    expect(explainBlocked(chart, DAY, lasting(24))).toBeUndefined()
  })
})

describe('the request', () => {
  it("is the chart's own query of one event, without what draws it", () => {
    const filter = { property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }
    const chart = spec({
      ...counting(TOTAL, UNIQUE_USERS),
      breakdowns: [{ property: '$os' }],
      breakdownLimit: 25,
      formulas: [{ expression: 'A / B' }],
      filterGroups: [{ filters: [filter] }],
      includeBots: true,
      includeCookieless: true,
    })
    const request = explainRequest(chart, chart.events[1], HOUR, lasting(3))

    expect(request.spec).toEqual(
      spec({
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'event_1' }, aggregation: UNIQUE_USERS }],
        filterGroups: [{ filters: [filter] }],
        includeBots: true,
        includeCookieless: true,
      }),
    )
    const { from, to } = request.timeRange ?? {}
    expect([from && timestampDate(from), to && timestampDate(to)]).toEqual([lasting(3).from, lasting(3).to])
    expect(request.granularity).toBe(HOUR)
    expect(validator.validate(ExplainRequestSchema, request).kind).toBe('valid')
    // The chart goes on drawing with its own.
    expect(chart.breakdowns).toHaveLength(1)
  })

  // The server picks a note's days and counts them by the day, so it takes neither with one.
  it('is about the days after a note where it has one', () => {
    const chart = spec({ ...counting(UNIQUE_USERS), breakdowns: [{ property: '$os' }], breakdownLimit: 25 })
    const request = explainRequest(chart, chart.events[0], DAY, lasting(7 * 24), 'd0v0k0qg0000000000a0')

    expect(request).toEqual(
      create(ExplainRequestSchema, { spec: spec(counting(UNIQUE_USERS)), annotationId: 'd0v0k0qg0000000000a0' }),
    )
    expect(validator.validate(ExplainRequestSchema, request).kind).toBe('valid')
  })
})
