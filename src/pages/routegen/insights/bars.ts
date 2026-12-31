import { t } from '@lingui/core/macro'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { alignRangeStart, clampGranularity, isGranularityAllowed } from '@/lib/granularity'
import { type RetentionDays, rowsGranularity } from './retention-days'

// How a range is cut into bars, or into the rows of a retention. The server draws a link to a chart by the same rules
// (open.go in pug's insightshares), and bars.test.ts goes through a table of cases that both share.

const { MINUTE, HOUR, DAY } = Granularity

/** Whether a chart has no bars over time. A request for one names a size for them all the same. */
export const hasNoBars = (insightType: InsightType) =>
  insightType === InsightType.WEEKDAY_HOUR || insightType === InsightType.HOW_OFTEN

// From one hour to the next, almost everybody is gone.
const isTooShort = (insightType: InsightType | undefined, size: Granularity) =>
  insightType === InsightType.NEW_AND_LOST && (size === HOUR || size === MINUTE)

/** The size picked, or a day where a chart has no bars that short. */
export const shortestBars = (insightType: InsightType | undefined, picked: Granularity) =>
  isTooShort(insightType, picked) ? DAY : picked

/** Why a chart can't have bars of a size over any range, or null where it can. */
export const barsBlockedReason = (insightType: InsightType, size: Granularity) =>
  isTooShort(insightType, size) ? t`Too short to say who is lost` : null

/** The size of a chart's bars over a range: the one picked, or else one that the range and a retention's columns allow. */
export const barsOver = (
  { insightType, ...days }: { insightType: InsightType } & RetentionDays,
  picked: Granularity,
  range: TimeRange | undefined,
) => {
  if (hasNoBars(insightType)) return clampGranularity(DAY, range)
  const fitted = clampGranularity(shortestBars(insightType, picked), range)
  return insightType === InsightType.RETENTION ? rowsGranularity(days, fitted, range) : fitted
}

/**
 * Where a request for a chart starts: with a whole bar. A chart without any starts on a whole hour, as a tile does on a
 * board by hour, and on a day over a range too long for such a board.
 */
export const firstBar = (insightType: InsightType, range: TimeRange, granularity: Granularity, timeZone: string) => {
  const ownStart = isGranularityAllowed(HOUR, range) ? HOUR : DAY
  return alignRangeStart(range, hasNoBars(insightType) ? ownStart : granularity, timeZone)
}
