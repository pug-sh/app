import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { Granularity, QueryRequestSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { toProtoTimeRange } from '@/lib/timestamp'
import { validationRegistry } from '@/network/transport'
import { errorFromBody, refusedOn } from '@/test/rpc-errors'
import refusal from './__fixtures__/session-stats-unknown-type.json'
import { comparisonFits, refusesSessionStats } from './session-stats'
import { buildSessionStatsQuery } from './traffic-queries'

describe('refusesSessionStats', () => {
  // Captured from a server that predates SESSION_STATS: it reads the type's name as unset, so it refuses the type.
  it("reads an older server's refusal of the type", () => {
    expect(refusesSessionStats(errorFromBody(refusal))).toBe(true)
  })

  it('leaves a refusal of anything else in the request alone', () => {
    expect(refusesSessionStats(refusedOn(Code.InvalidArgument, 'comparison_time_range'))).toBe(false)
  })

  it('reads only an InvalidArgument', () => {
    expect(refusesSessionStats(refusedOn(Code.FailedPrecondition, 'spec.insight_type'))).toBe(false)
  })

  it("leaves this build's own refusal, an outage and a stray error alone", () => {
    expect(refusesSessionStats(new ConnectError('spec.insight_type: value is required', Code.Unknown))).toBe(false)
    expect(refusesSessionStats(new ConnectError('HTTP 503', Code.Unavailable))).toBe(false)
    expect(refusesSessionStats(new Error('spec.insight_type'))).toBe(false)
  })
})

describe('comparisonFits', () => {
  const HOUR = 3_600_000
  const DAY = 24 * HOUR
  const window = { from: new Date(Date.UTC(2026, 6, 1)), to: new Date(Date.UTC(2026, 6, 31)) }
  const start = window.from.getTime()
  const length = window.to.getTime() - start
  const period = (from: number, to: number) => ({ from: new Date(from), to: new Date(to) })

  // The server's own rules, run by the validator the transport runs before a request is sent.
  const validator = createValidator({ registry: validationRegistry })
  const rulesAccept = (prior: TimeRange) =>
    validator.validate(
      QueryRequestSchema,
      create(QueryRequestSchema, {
        ...buildSessionStatsQuery('page_view'),
        granularity: Granularity.DAY,
        timeRange: create(TimeRangeSchema, toProtoTimeRange(window)),
        comparisonTimeRange: create(TimeRangeSchema, toProtoTimeRange(prior)),
      }),
    ).kind === 'valid'

  it.each([
    ['ends as the window starts', true, period(start - length, start)],
    ['ends 1 ms into the window', false, period(start - length + 1, start + 1)],
    ['is 4 days longer than the window', true, period(start - length - 96 * HOUR, start)],
    ['is 4 days and 1 ms longer', false, period(start - length - 96 * HOUR - 1, start)],
    ['starts 370 days before the window', true, period(start - 370 * DAY, start - 369 * DAY)],
    ['starts 1 ms earlier still', false, period(start - 370 * DAY - 1, start - 369 * DAY - 1)],
  ])('a prior period that %s fits: %s', (_, fits, prior) => {
    expect(comparisonFits(window, prior)).toBe(fits)
    expect(rulesAccept(prior)).toBe(fits)
  })
})
