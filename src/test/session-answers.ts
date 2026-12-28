import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
  InsightType,
  type QueryRequest,
  type QueryResponse,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'

const DAY = 86_400_000

// A value per day of the range asked about, where undefined is a day without a session.
type Days = readonly (number | undefined)[]

/**
 * A question about sessions, answered as the server does. Its days are the same whoever asks, and only SESSION_STATS has
 * the number for the whole range. A trend of it has one series, or one per value of a breakdown.
 */
export const sessionAnswer = (
  { spec, timeRange }: QueryRequest,
  days: Days,
  total: number,
  splits: readonly Record<string, string>[] = [{}],
): QueryResponse => {
  const from = tsToDate(timeRange?.from)?.getTime() ?? 0
  const points = days.flatMap((value, day) =>
    value === undefined ? [] : [{ time: timestampFromDate(new Date(from + day * DAY)), value }],
  )
  if (spec?.insightType === InsightType.SESSION_STATS) {
    const metrics = spec.session?.metrics.map(metric => ({ metric, total, points })) ?? []
    return create(QueryResponseSchema, { result: { case: 'sessionStats', value: { metrics } } })
  }
  const eventKind = spec?.session?.scope?.kind || '$session'
  const series = points.length > 0 ? splits.map(breakdown => ({ eventKind, breakdown, points })) : []
  return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
}
