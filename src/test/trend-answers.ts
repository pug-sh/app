import type { MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import type { TrendSeriesSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

const DAY_MS = 86_400_000

/** What is usual on the whole days of a period, as the server says it of an event that was in before them. */
export const usualOn = (start: Date, end: Date) => {
  const first = Math.ceil(start.getTime() / DAY_MS)
  const days = Math.max(0, Math.floor(end.getTime() / DAY_MS) - first)
  return Array.from({ length: days }, (_, day) => ({
    time: timestampFromDate(new Date((first + day) * DAY_MS)),
    low: 2,
    high: 4,
  }))
}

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
