import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { durationFromMs, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  type QueryResponse,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { toProtoTimeRange } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { errorFromBody, refusedOn } from '@/test/rpc-errors'
import { sessionAnswer } from '@/test/session-answers'
import refusal from '../overview/__fixtures__/session-stats-unknown-type.json'
import { rangeTotal } from './helpers'
import { askWithTotalAtom } from './session-total'

const { TRENDS, SESSION_STATS, FUNNEL } = InsightType
const { SESSIONS, AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION, ENTRY } = SessionMetric

const WEEK = { from: new Date('2026-05-04T00:00:00Z'), to: new Date('2026-05-10T23:59:59.999Z') }
// Few sessions on Monday and many on Tuesday, so the week's own rate isn't the days' average of 25.
const DAYS = [40, 10]
const OWN = 13

const asked = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
  create(QueryRequestSchema, {
    spec: { insightType: TRENDS, includeCookieless: true, includeBots: true, ...spec },
    granularity: Granularity.DAY,
    timeRange: toProtoTimeRange(WEEK),
    maxAge: durationFromMs(60_000),
  })
const bounces = (kind = 'page_view') => asked({ session: { metric: BOUNCE_RATE, scope: { kind } } })

const server = (answer: (request: QueryRequest) => QueryResponse = request => sessionAnswer(request, DAYS, OWN)) =>
  vi.fn(async (request: QueryRequest) => answer(request))

const seriesOf = ({ result }: QueryResponse) => (result.case === 'trends' ? result.value.series : undefined)

describe('the number of a whole range', () => {
  it.each([
    ['a bounce rate', BOUNCE_RATE],
    ['a duration', AVG_DURATION],
    ['events per session', AVG_EVENTS_PER_SESSION],
  ])('comes from the server for %s, and its line with it', async (_, metric) => {
    const ask = server()
    const request = asked({ session: { metric, scope: { kind: 'page_view' } } })
    const answer = await createStore().set(askWithTotalAtom, request, ask)

    expect(ask).toHaveBeenCalledTimes(1)
    const [sent] = ask.mock.calls[0]
    expect(sent.spec?.insightType).toBe(SESSION_STATS)
    expect(sent.spec?.session?.metrics).toEqual([metric])
    expect(validator.validate(QueryRequestSchema, sent).kind).toBe('valid')
    // The rest of the question is the chart's own.
    const { spec: _spec, ...rest } = sent
    const { spec: _asked, ...own } = request
    expect(rest).toEqual(own)
    expect([sent.spec?.session?.scope?.kind, sent.spec?.includeBots]).toEqual(['page_view', true])

    const series = seriesOf(answer)
    expect(series?.map(({ eventKind, points }) => [eventKind, points.map(({ value }) => value)])).toEqual([
      ['page_view', DAYS],
    ])
    expect(series?.map(rangeTotal)).toEqual([OWN])
  })

  it('names the series of any event as a trend does', async () => {
    const answer = await createStore().set(askWithTotalAtom, bounces(''), server())
    expect(seriesOf(answer)?.[0].eventKind).toBe('$session')
  })

  it('says when a stored answer was made', async () => {
    const computedAt = timestampFromDate(new Date('2026-05-10T12:00:00Z'))
    const stored = server(request => ({ ...sessionAnswer(request, DAYS, OWN), computedAt }))
    expect((await createStore().set(askWithTotalAtom, bounces(), stored)).computedAt).toEqual(computedAt)
  })

  // The server's total is 0 then, which would read as a rate of 0%.
  it('is no 0 for a range that nobody came in', async () => {
    const answer = await createStore().set(
      askWithTotalAtom,
      bounces(),
      server(request => sessionAnswer(request, [], 0)),
    )
    expect(seriesOf(answer)).toEqual([])
  })

  it.each([
    ['a count of sessions', { session: { metric: SESSIONS, scope: {} } }],
    ['a split rate', { session: { metric: BOUNCE_RATE, scope: {} }, breakdowns: [{ property: '$os' }] }],
    ['entry pages', { session: { metric: ENTRY, scope: {} }, breakdowns: [{ property: '$pathname' }] }],
    ['an average of events', { events: [{ aggregation: AggregationType.AVG, aggregationProperty: 'amount' }] }],
    ['a funnel', { insightType: FUNNEL }],
  ])('is left out of %s, which is asked as it was', async (_, spec) => {
    const ask = server()
    const request = asked(spec)
    const answer = await createStore().set(askWithTotalAtom, request, ask)
    expect(ask.mock.calls).toEqual([[request]])
    expect(answer).toBe(await ask.mock.results[0].value)
    expect(seriesOf(answer)?.map(rangeTotal) ?? []).not.toContain(OWN)
  })

  // Captured from a server that predates SESSION_STATS.
  it('does without where the server is too old, and asks it that way from then on', async () => {
    const old = server(request => {
      if (request.spec?.insightType === SESSION_STATS) throw errorFromBody(refusal)
      return sessionAnswer(request, DAYS, OWN)
    })
    const store = createStore()
    for (const calls of [2, 3]) {
      const answer = await store.set(askWithTotalAtom, bounces(), old)
      expect(seriesOf(answer)?.map(rangeTotal)).toEqual([undefined])
      expect(old).toHaveBeenCalledTimes(calls)
    }
  })

  it('leaves any other failure to who asked, and asks for it again the next time', async () => {
    const failure = refusedOn(Code.InvalidArgument, 'time_range')
    const ask = vi.fn().mockRejectedValue(failure)
    const store = createStore()
    await expect(store.set(askWithTotalAtom, bounces(), ask)).rejects.toBe(failure)
    await expect(store.set(askWithTotalAtom, bounces(), ask)).rejects.toBe(failure)
    expect(ask.mock.calls.map(([request]) => request.spec.insightType)).toEqual([SESSION_STATS, SESSION_STATS])
  })
})
