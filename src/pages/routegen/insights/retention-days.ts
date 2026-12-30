import { t } from '@lingui/core/macro'
import { Granularity, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { isGranularityAllowed } from '@/lib/granularity'
import { QUERY_LIMITS } from '@/lib/query-limits'

/** Some of the days since somebody started, both included. Day 0 is the one they started on. */
export type DayRange = { readonly firstDay: number; readonly lastDay: number }

/** What the columns of a retention are: 24-hour days in place of the calendar's, and ranges in place of each one. */
export type RetentionDays = { readonly rollingDays: boolean; readonly dayRanges: readonly DayRange[] }

const { DAY, WEEK, MONTH } = Granularity

/** The columns of a saved query. */
export const daysOf = (spec: InsightQuerySpec): RetentionDays => ({
  rollingDays: spec.retentionRollingDays,
  dayRanges: spec.retentionDayRanges,
})

export const MAX_RANGES = QUERY_LIMITS.dayRanges ?? Number.POSITIVE_INFINITY
const MAX_DAY = QUERY_LIMITS.lastDay ?? Number.POSITIVE_INFINITY

/** The day somebody typed, or undefined for anything else. */
export const parseDay = (text: string) => (/^\d+$/.test(text.trim()) ? Math.min(Number(text), MAX_DAY) : undefined)

const isDay = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_DAY

/** The ranges an address has as pairs of days, or undefined where it has anything else. */
export const parseDayRanges = (value: unknown): DayRange[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RANGES) return undefined
  const known = value.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(isDay) && pair[0] <= pair[1])
  return known ? value.map(([firstDay, lastDay]) => ({ firstDay, lastDay })) : undefined
}

/** In the order the server takes them in. Those that aren't over yet are then always the last ones. */
export const sortedRanges = (ranges: readonly DayRange[]) => ranges.toSorted((a, b) => a.lastDay - b.lastDay)

/** The one to add after the last: as long, and right behind it. */
export const nextRange = (ranges: readonly DayRange[]): DayRange => {
  const last = ranges.at(-1)
  if (!last) return { firstDay: 1, lastDay: 7 }
  const firstDay = Math.min(last.lastDay + 1, MAX_DAY)
  return { firstDay, lastDay: Math.min(firstDay + last.lastDay - last.firstDay, MAX_DAY) }
}

export const rangeName = ({ firstDay, lastDay }: DayRange) =>
  firstDay === lastDay ? t`Day ${lastDay}` : t`Days ${firstDay}–${lastDay}`

/** Why the rows can't be of this size, or null where they can. The server refuses the pair. */
export const rowsBlockedReason = ({ rollingDays, dayRanges }: RetentionDays, granularity: Granularity) => {
  if (dayRanges.length > 0) {
    return [DAY, WEEK, MONTH].includes(granularity) ? null : t`Day ranges need a row for each day, week or month`
  }
  return rollingDays && granularity !== DAY ? t`24-hour days need a row for each day` : null
}

/** The size of the rows: the one picked, or a day where the columns need that and the dates have room for it. */
export const rowsGranularity = (days: RetentionDays, picked: Granularity, range: TimeRange | undefined) =>
  rowsBlockedReason(days, picked) && isGranularityAllowed(DAY, range) ? DAY : picked

/** Why the page draws no chart: its dates have no room for a row for each day, which the columns need. */
export const datesBlockedReason = (days: RetentionDays, granularity: Granularity) => {
  if (!rowsBlockedReason(days, granularity)) return null
  return t`24-hour days need a time range of at most 365 days. Pick a shorter one, or use day ranges.`
}

/** Why a tile isn't drawn: its board has one granularity for all of them, and its columns don't go with it. */
export const boardBlockedReason = (spec: InsightQuerySpec | undefined, granularity: Granularity) => {
  if (!spec || !rowsBlockedReason(daysOf(spec), granularity)) return undefined
  if (spec.retentionDayRanges.length > 0) {
    return t`Day ranges need a board by day, week or month. Set the board's granularity to one of these.`
  }
  return t`24-hour days need a board by day. Set the board's granularity to Day, or use day ranges in this tile.`
}

/** What the columns say, where somebody chose them. */
export const columnsHint = ({ rollingDays, dayRanges }: RetentionDays) => {
  if (dayRanges.length === 0) {
    if (!rollingDays) return undefined
    return t`A day is 24 hours from the moment somebody starts, so a row gets its first number a day later.`
  }
  if (rollingDays) {
    return t`Each column counts only its own days. A day is 24 hours from the moment somebody starts, and day 0 is the first.`
  }
  return t`Each column counts only its own days. Day 0 is the day somebody starts.`
}
