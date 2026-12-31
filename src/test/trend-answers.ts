import type { MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import type { TrendSeriesSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

/**
 * The lines of a trend over one day, as the server sends them. Once one of several events has something, each of them
 * has a line, of zeros if it has nothing itself. So one that never came in looks like one whose amounts are all 0.
 * `valueOf` gives undefined for an event that isn't in.
 */
export const trendSeries = (
  kinds: readonly string[],
  day: Date,
  valueOf: (kind: string) => number | undefined,
): MessageInitShape<typeof TrendSeriesSchema>[] => {
  const values = kinds.map(valueOf)
  if (values.every(value => value === undefined)) return []
  return kinds.map((eventKind, eventIndex) => ({
    eventKind,
    eventIndex,
    points: [{ time: timestampFromDate(day), value: values[eventIndex] ?? 0 }],
  }))
}
