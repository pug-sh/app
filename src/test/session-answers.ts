import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
  type QueryRequest,
  type QueryResponse,
  QueryResponseSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'

const DAY = 86_400_000

// A value per day of the range asked about, where undefined is a day without a session.
type Days = readonly (number | undefined)[]

const { AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION } = SessionMetric
const AVERAGES: readonly (SessionMetric | undefined)[] = [AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION]

/**
 * A trend of sessions, answered as the server does: one series, or one per value of a breakdown. Of an average or a rate
 * each has `total`, its number for the whole range. Leave that out for a server too old to send it.
 */
export const sessionAnswer = (
  { spec, timeRange }: QueryRequest,
  days: Days,
  total?: number,
  splits: readonly Record<string, string>[] = [{}],
): QueryResponse => {
  const from = tsToDate(timeRange?.from)?.getTime() ?? 0
  const points = days.flatMap((value, day) =>
    value === undefined ? [] : [{ time: timestampFromDate(new Date(from + day * DAY)), value }],
  )
  const eventKind = spec?.session?.scope?.kind || '$session'
  const own = AVERAGES.includes(spec?.session?.metric) ? { total } : undefined
  const series = points.length > 0 ? splits.map(breakdown => ({ eventKind, breakdown, points, ...own })) : []
  return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
}
