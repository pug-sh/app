import { t } from '@lingui/core/macro'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { alignRangeStart, granularityDisabledReason } from '@/lib/granularity'
import { shiftCalendar } from '../dashboards/compare-query'

// In the menus, the hours of a week are a view of Trends. To the server they are a question of their own, WEEKDAY_HOUR,
// which is what an address, a tile and a link keep.

const { UNSPECIFIED, TOTAL, UNIQUE_USERS } = AggregationType
const COUNTS: ReadonlySet<unknown> = new Set([UNSPECIFIED, TOTAL, UNIQUE_USERS])

const isCount = (aggregation: AggregationType = TOTAL) => COUNTS.has(aggregation)

/** Why something is off beside the hours of a week, where they are drawn. */
export const notWithWeekdayHour = () => t`Doesn't go with Weekday and hour`

/** Why a measure can't be picked beside them, or null where it can. */
export const measureBlockedReason = (aggregation: AggregationType) =>
  isCount(aggregation) ? null : notWithWeekdayHour()

/** Why a trend can't be drawn by the hours of a week, or null where it can. */
export const weekdayHourBlockedReason = ({
  events,
  breakdowns,
  formulas,
}: {
  events: readonly { aggregation?: AggregationType }[]
  breakdowns: readonly unknown[]
  formulas: readonly unknown[]
}) => {
  if (formulas.length > 0) return t`Doesn't go with a formula`
  if (events.length > 1 || breakdowns.length > 0) return t`Needs one event and no breakdown`
  return events.every(({ aggregation }) => isCount(aggregation)) ? null : t`Needs total events or unique users`
}

/** Why the hours of a week can't be read over a range. They take as long a one as days do, whatever goes with them. */
export const weekdayHourRangeReason = (insightType: InsightType | undefined, range: TimeRange | undefined) =>
  insightType === InsightType.WEEKDAY_HOUR ? granularityDisabledReason(Granularity.DAY, range) : null

/**
 * Where a chart on a board starts: on one of the board's own buckets, as the answers that the server keeps ready do. A
 * year by the hours of a week starts on a day instead, since a whole week or month at its start would make it too long.
 * A board's own year is 365 days and today, so there they start a day later, as they do on a public link.
 */
export const boardRangeStart = (
  insightType: InsightType | undefined,
  range: TimeRange,
  granularity: Granularity,
  timeZone: string,
) => {
  const { from, to } = range
  const dayLater = { from: shiftCalendar(from, 'day', 1, timeZone), to }
  const starts = [
    alignRangeStart(range, granularity, timeZone),
    alignRangeStart(range, Granularity.DAY, timeZone),
    alignRangeStart(dayLater, Granularity.DAY, timeZone),
  ]
  return starts.find(start => weekdayHourRangeReason(insightType, { from: start, to }) === null) ?? from
}
