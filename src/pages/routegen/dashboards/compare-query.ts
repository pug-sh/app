import { create } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { ComparePeriod, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  type InsightQuerySpec,
  type QueryRequest,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { alignRangeStart } from '@/lib/granularity'
import { formatAgo } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { toProtoTimeRange } from '@/lib/timestamp'
import { civilToInstant, type ZonedCivil, zonedCivil } from '@/lib/timezone'
import { sentSpec, withoutUsualRange } from '../insights/formula-series'
import { emptyReadsAsZero } from '../insights/helpers'
import { drawnViewMode, getInitialDashboardTileViewMode } from './tile-settings'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

// Finest-first: priorUnit takes the first that fits.
const CALENDAR_UNITS = ['day', 'week', 'month', 'year'] as const

type CalendarUnit = (typeof CALENDAR_UNITS)[number]
type PriorUnit = CalendarUnit | 'duration'

// What a comparison runs against: the previous period, the same window a fixed offset back, or nothing.
export const COMPARE_TO = ['prior', '1w', '4w', '1m', '1y', 'off'] as const

// 52w is never picked: a weekly line draws it for 1y (see lineCompareTo).
export type CompareTo = (typeof COMPARE_TO)[number] | '52w'
export type CompareOffset = Exclude<CompareTo, 'prior' | 'off'>

// The window actually sent beside the one the user picked, read in the project's reporting zone.
export interface CompareWindow {
  queried: TimeRange
  selected: TimeRange
  granularity: Granularity
  timeZone: string
  // A chart pairs the two windows bucket for bucket; a total compares one figure.
  byBucket?: boolean
}

const isCivilMidnight = (c: ZonedCivil) => !c.hour && !c.minute && !c.second && !c.ms

// A UTC date used purely as a calendar, so no DST rule applies.
const civilDayOfWeek = (c: ZonedCivil) => new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay()

// Keyed by unit so adding one is a compile error, not a silently wrong answer.
const UNIT_STARTS: Record<CalendarUnit, (c: ZonedCivil) => boolean> = {
  day: () => true,
  // Monday-anchored, like the presets this classifies and the weeks of a chart.
  week: c => civilDayOfWeek(c) === 1,
  month: c => c.day === 1,
  year: c => c.month === 1 && c.day === 1,
}

const UNIT_STEPS: Record<CalendarUnit, { days: number; months: number }> = {
  day: { days: 1, months: 0 },
  week: { days: 7, months: 0 },
  month: { days: 0, months: 1 },
  year: { days: 0, months: 12 },
}

/** Civil arithmetic in the reporting zone: a DST day is 23 or 25 hours, February is short. */
export const shiftCalendar = (d: Date, unit: CalendarUnit, steps: number, timeZone: string) => {
  const c = zonedCivil(d, timeZone)
  const { days, months } = UNIT_STEPS[unit]
  const cal = new Date(Date.UTC(c.year, c.month - 1, c.day))
  cal.setUTCDate(cal.getUTCDate() + days * steps)
  if (months) {
    cal.setUTCMonth(cal.getUTCMonth() + months * steps)
    // Month and year overflow forward out of a shorter target: Mar 31 back a month is Feb 31, which Date
    // reads as Mar 3.
    if (cal.getUTCDate() !== c.day) cal.setUTCDate(0)
  }
  const shifted = { ...c, year: cal.getUTCFullYear(), month: cal.getUTCMonth() + 1, day: cal.getUTCDate() }
  return civilToInstant(shifted, timeZone)
}

const BUCKET_UNITS = {
  [Granularity.UNSPECIFIED]: null,
  [Granularity.MINUTE]: null,
  [Granularity.HOUR]: null,
  [Granularity.DAY]: 'day',
  [Granularity.WEEK]: 'week',
  [Granularity.MONTH]: 'month',
} as const satisfies Record<Granularity, CalendarUnit | null>

// The calendar period a window is a slice of: the smallest unit it starts on and still fits inside.
// Measured by advancing the start a whole unit, or a 25-hour "Yesterday" reads as rolling.
const priorUnit = ({ queried, selected, granularity, timeZone, byBucket }: CompareWindow): PriorUnit => {
  const from = zonedCivil(selected.from, timeZone)
  if (!isCivilMidnight(from)) return 'duration'
  const fits = CALENDAR_UNITS.findIndex(
    u => UNIT_STARTS[u](from) && selected.to <= shiftCalendar(selected.from, u, 1, timeZone),
  )
  if (fits < 0) return 'duration'
  // Flooring can start the queried window a bucket earlier: Today on weekly buckets starts on Monday, and a day
  // back would land inside it. It goes back up to a whole bucket instead.
  const bucket = BUCKET_UNITS[granularity]
  const last = bucket ? Math.max(fits, CALENDAR_UNITS.indexOf(bucket)) : fits
  // A chart's period spans a whole bucket: a week back from July's floors to June 1, and its one bucket holds 25 days.
  const unit = CALENDAR_UNITS.slice(byBucket ? last : fits, last + 1).find(
    u => shiftCalendar(queried.to, u, -1, timeZone) <= queried.from,
  )
  return unit ?? 'duration'
}

// The same elapsed slice of the previous period: a 09:00 "Today" compares against yesterday
// 00:00 to 09:00. The unit comes off `selected`, since flooring can park a rolling start on a boundary.
export const priorPeriodRange = (compareWindow: CompareWindow): TimeRange => {
  const { queried, timeZone } = compareWindow
  const unit = priorUnit(compareWindow)
  // Both endpoints move, so a shorter prior period can't reach into the current one.
  if (unit !== 'duration') {
    return {
      from: shiftCalendar(queried.from, unit, -1, timeZone),
      to: shiftCalendar(queried.to, unit, -1, timeZone),
    }
  }

  const durationMs = Math.max(0, queried.to.getTime() - queried.from.getTime())
  return { from: new Date(queried.from.getTime() - durationMs), to: new Date(queried.from) }
}

// The part of a window that has happened by now. A day picked in the calendar ends at 23:59:59.999, and the chart an
// alert email links ends a day after the email, so compared whole, either would read as a fall. A window that hasn't
// started stays as it is, since it would end before its start.
export const untilNow = (range: TimeRange, now: number) =>
  range.from.getTime() < now && now < range.to.getTime() ? { from: range.from, to: new Date(now) } : range

// `days` is the most days the offset spans: a month back from Apr 1 is 31.
const OFFSETS: Record<CompareOffset, { unit: CalendarUnit; steps: number; days: number }> = {
  '1w': { unit: 'week', steps: 1, days: 7 },
  '4w': { unit: 'week', steps: 4, days: 28 },
  '1m': { unit: 'month', steps: 1, days: 31 },
  '1y': { unit: 'year', steps: 1, days: 366 },
  '52w': { unit: 'week', steps: 52, days: 364 },
}

export const compareAgo = (offset: CompareOffset) => formatAgo(OFFSETS[offset].steps, OFFSETS[offset].unit)

// Said where a comparison would show, when its window held no data.
export const noDataText = (compareTo: Exclude<CompareTo, 'off'>) => {
  if (compareTo === 'prior') return t`no prior data`
  const ago = compareAgo(compareTo)
  return t`no data ${ago}`
}

// The most days a bucket spans, so 4 weeks is shorter than a month. Total over Granularity, so a new size
// has to say how long it is.
const BUCKET_DAYS = {
  [Granularity.UNSPECIFIED]: 0,
  [Granularity.MINUTE]: 0,
  [Granularity.HOUR]: 0,
  [Granularity.DAY]: 1,
  [Granularity.WEEK]: 7,
  [Granularity.MONTH]: 31,
} as const satisfies Record<Granularity, number>

// A dashed line pairs its points with the chart's by position. An offset shorter than a bucket starts
// its window inside the bucket before, so each point would show the bucket before, not the offset: a
// month back under "1 week ago" on monthly buckets. The previous period names no offset, so it draws.
export const drawsByBucket = (compareTo: Exclude<CompareTo, 'off'>, granularity: Granularity) =>
  compareTo === 'prior' || OFFSETS[compareTo].days >= BUCKET_DAYS[granularity]

// A line or area chart draws the comparison as a dashed line, bucket for bucket; a KPI as a delta on its figure. Takes
// the view a chart is drawn in (see drawnViewMode).
export const drawsComparisonLine = (viewMode: DashboardTileViewMode | undefined) => {
  if (viewMode === DashboardTileViewMode.KPI) return false
  const drawn = getInitialDashboardTileViewMode(viewMode)
  return drawn === DashboardTileViewMode.LINE || drawn === DashboardTileViewMode.AREA
}

// A chart lays one dashed series over its one live series, bucket for bucket, so both windows must be gridded whole: a
// count or sum is, and so is anything said of sessions. An average of events starts at its first bucket with data. A KPI
// compares one figure, whatever makes it up. With formulas, the one series is a formula over hidden events.
export const compareBlockedReason = (viewMode: DashboardTileViewMode, spec: InsightQuerySpec | undefined) => {
  // A funnel over time is a line in any view, and has every bucket.
  if (spec?.includePoints) return spec.breakdowns.length > 0 ? t`Needs no breakdown` : null
  const drawn = drawnViewMode(spec, viewMode)
  if (drawn === DashboardTileViewMode.KPI) return null
  if (!drawsComparisonLine(drawn)) return t`Needs a line or area chart`
  if (spec && spec.formulas.length > 0) {
    if (spec.formulas.length > 1 || spec.events.some(entry => !entry.hidden) || spec.breakdowns.length > 0) {
      return t`Needs one formula, every event hidden and no breakdown`
    }
  } else if (!spec || spec.events.length > 1 || spec.breakdowns.length > 0) {
    return t`Needs one event and no breakdown`
  }
  if (!spec.session && !emptyReadsAsZero(spec)) return t`Needs a count or a sum`
  return null
}

/** Whether a chart is drawn beside the period just before its own, the only earlier one that Insights has. */
export const drawsPrior = (compareTo: CompareTo, viewMode: DashboardTileViewMode, spec: InsightQuerySpec | undefined) =>
  compareTo === 'prior' && !compareBlockedReason(viewMode, spec)

// A month or a year back from a Monday is rarely a Monday, so a weekly line's first point would hold part
// of a week. It goes back the nearest whole weeks instead.
export const lineCompareTo = (compareTo: CompareTo, granularity: Granularity) => {
  if (granularity !== Granularity.WEEK) return compareTo
  if (compareTo === '1m') return '4w'
  if (compareTo === '1y') return '52w'
  return compareTo
}

// An offset moves the start back in the reporting zone's calendar and keeps the current window's
// length. Moving the end by a month as well would empty a month-end window: Mar 30 and Mar 31 both
// land on Feb 28.
export const comparisonRange = (compareWindow: CompareWindow, compareTo: Exclude<CompareTo, 'off'>): TimeRange => {
  if (compareTo === 'prior') return priorPeriodRange(compareWindow)
  const { queried, timeZone } = compareWindow
  const { unit, steps } = OFFSETS[compareTo]
  const from = shiftCalendar(queried.from, unit, -steps, timeZone)
  return { from, to: new Date(from.getTime() + queried.to.getTime() - queried.from.getTime()) }
}

// A dashboard tile stores its setting as the proto enum, which offers only none and the previous period.
export const compareToFromPeriod = (period: ComparePeriod | undefined): CompareTo =>
  period === ComparePeriod.PRIOR ? 'prior' : 'off'

// The server counts from the exact start it's sent. A chart pairs the two windows bucket for bucket, so `byBucket`
// starts the earlier one on a whole bucket, like the current one; a total keeps the current window's length instead,
// and so does a chart that a link starts inside a bucket.
export const buildComparisonQuery = (
  query: QueryRequest | undefined,
  compareWindow: CompareWindow,
  compareTo: CompareTo,
): QueryRequest | undefined => {
  if (!query) return undefined
  if (compareTo === 'off') return undefined
  const { queried, timeZone, byBucket } = compareWindow
  // A zero or negative-length window has nothing to compare against.
  if (queried.to.getTime() <= queried.from.getTime()) return undefined

  const range = comparisonRange(compareWindow, compareTo)
  const wholeStart = (window: TimeRange) => alignRangeStart(window, query.granularity, timeZone)
  const startsWhole = wholeStart(queried).getTime() === queried.from.getTime()
  const from = byBucket && startsWhole ? wholeStart(range) : range.from
  return create(QueryRequestSchema, {
    ...query,
    // The usual range is said of the chart's own dates.
    spec: query.spec && sentSpec(withoutUsualRange(query.spec)),
    timeRange: create(TimeRangeSchema, toProtoTimeRange({ from, to: range.to })),
  })
}

const PRIOR_UNIT_LABELS: Record<CalendarUnit, MessageDescriptor> = {
  day: msg`vs prior day`,
  week: msg`vs prior week`,
  month: msg`vs prior month`,
  year: msg`vs prior year`,
}

// Reads the unit off priorPeriodRange's own rule, so the badge can't name a period the query didn't use.
export const formatComparePeriodLabel = (compareWindow: CompareWindow) => {
  const unit = priorUnit(compareWindow)
  if (unit !== 'duration') return i18n._(PRIOR_UNIT_LABELS[unit])

  const { queried } = compareWindow
  // Floored so a window running to now counts whole days, with an hour's give for a day a clock change shortened.
  const days = Math.floor((Math.max(0, queried.to.getTime() - queried.from.getTime()) + HOUR_MS) / DAY_MS)
  if (days <= 1) return t`vs prior 24h`
  const weeks = days / 7
  if (days >= 14 && days < 60 && Number.isInteger(weeks)) return t`vs prior ${weeks}w`
  if (days < 60) return t`vs prior ${days}d`
  const months = Math.round(days / 30)
  return t`vs prior ${months}mo`
}

// Names the window comparisonRange queries, so the label can't name a period the query didn't use.
export const formatCompareLabel = (compareWindow: CompareWindow, compareTo: Exclude<CompareTo, 'off'>) => {
  if (compareTo === 'prior') return formatComparePeriodLabel(compareWindow)
  const ago = compareAgo(compareTo)
  return t`vs ${ago}`
}
