import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { DatePreset, TimeRange } from '@/components/date-range-picker'
import { clampRange } from './granularity'
import { dateFormat, formatLocal } from './intl'
import { i18n } from './language'
import { civilToInstant, floorToZoneBucket, nextZoneBucket, zonedCivil } from './timezone'

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
// From the next day's start, since the hour before it can come twice: Cairo sets its clocks back at midnight.
export const endOfDay = (d: Date) => new Date(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1)

const MINUTE_MS = 60 * 1000

// A live window ends at the start of the current minute, so loads within a minute send the same query and the
// server's 60 s query cache answers the repeats. The server reads a `to` up to 2 minutes behind its clock as live
// (rollup30mLiveSlack in pug); further back, a live window's last partial half hour is read from raw events instead
// of the rollup. Keep the floor under that.
const presetNow = () => new Date(Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS)

// In a period's first minute the floor is the period's start, an empty window, so end there at the exact time.
const endingNow = (from: Date, now: Date) => (now.getTime() > from.getTime() ? now : new Date())

// Each resolver below works from one reading of the clock, now: the minute's start unless its caller passes another.
const fromPreset = (preset: DatePreset, now?: Date): TimeRange => ({ ...preset.resolve(now), label: preset.label })

export const todayRange = (now = presetNow()): TimeRange => {
  const from = startOfDay(now)
  return { from, to: endingNow(from, now) }
}

// Elapsed hours, not wall-clock: setHours is an hour off across a DST change.
const lastNHours = (n: number, now = presetNow()): TimeRange => {
  return { from: new Date(now.getTime() - n * 60 * 60 * 1000), to: now }
}

// oxlint-disable-next-line lingui/no-unlocalized-strings -- an id, which presetName words
const LAST_24_HOURS_PRESET: DatePreset = { label: 'Last 24 hours', resolve: now => lastNHours(24, now) }

// Shared with the Overview default so the two never drift.
export const last24HoursRange = () => fromPreset(LAST_24_HOURS_PRESET)

const lastNDays = (n: number, now = presetNow()): TimeRange => {
  const from = new Date(now)
  from.setDate(from.getDate() - n)
  return { from: startOfDay(from), to: now }
}

const lastNMonths = (n: number, now = presetNow()): TimeRange => {
  const from = new Date(now)
  from.setMonth(from.getMonth() - n)
  // setMonth overflows when the target month is shorter: three months before May 31 is Feb 31, which is Mar 3.
  if (from.getDate() !== now.getDate()) from.setDate(0)
  // +1 day keeps "Last 12 months" within the backend's 365-day cap for Day granularity.
  from.setDate(from.getDate() + 1)
  return { from: startOfDay(from), to: now }
}

const yesterday = (now = presetNow()): TimeRange => {
  const d = new Date(now)
  d.setDate(d.getDate() - 1)
  return { from: startOfDay(d), to: endOfDay(d) }
}

// Monday-anchored, matching the ISO week the server buckets on.
const startOfWeek = (d: Date) => {
  const day = d.getDay()
  const monday = new Date(d)
  monday.setDate(d.getDate() - (day === 0 ? 6 : day - 1))
  return startOfDay(monday)
}

const thisWeek = (now = presetNow()): TimeRange => {
  const from = startOfWeek(now)
  return { from, to: endingNow(from, now) }
}

const lastWeek = (now = presetNow()): TimeRange => {
  const thisMonday = startOfWeek(now)
  const lastMonday = new Date(thisMonday)
  lastMonday.setDate(thisMonday.getDate() - 7)
  const lastSunday = new Date(thisMonday)
  lastSunday.setDate(thisMonday.getDate() - 1)
  return { from: lastMonday, to: endOfDay(lastSunday) }
}

const thisMonth = (now = presetNow()): TimeRange => {
  const from = new Date(now.getFullYear(), now.getMonth(), 1)
  return { from, to: endingNow(from, now) }
}

const lastMonth = (now = presetNow()): TimeRange => {
  // Day 0 of this month is the last day of the previous one.
  const lastDay = new Date(now.getFullYear(), now.getMonth(), 0)
  return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: endOfDay(lastDay) }
}

const thisYear = (now = presetNow()): TimeRange => {
  const from = new Date(now.getFullYear(), 0, 1)
  return { from, to: endingNow(from, now) }
}

/* oxlint-disable lingui/no-unlocalized-strings -- ids, which presetName words */
const LAST_7_DAYS_PRESET: DatePreset = { label: 'Last 7 days', resolve: now => lastNDays(7, now) }
const LAST_30_DAYS_PRESET: DatePreset = { label: 'Last 30 days', resolve: now => lastNDays(30, now) }
const LAST_3_MONTHS_PRESET: DatePreset = { label: 'Last 3 months', resolve: now => lastNMonths(3, now) }

// What the Notes page opens on.
export const last3MonthsRange = () => fromPreset(LAST_3_MONTHS_PRESET)

// One list behind every page-level picker.
export const TIME_RANGE_PRESETS: DatePreset[] = [
  LAST_24_HOURS_PRESET,
  { label: 'Today', resolve: todayRange },
  { label: 'Yesterday', resolve: yesterday },
  LAST_7_DAYS_PRESET,
  { label: 'Last 14 days', resolve: now => lastNDays(14, now) },
  LAST_30_DAYS_PRESET,
  LAST_3_MONTHS_PRESET,
  { label: 'Last 6 months', resolve: now => lastNMonths(6, now) },
  { label: 'Last 12 months', resolve: now => lastNMonths(12, now) },
  { label: 'This week', resolve: thisWeek },
  { label: 'Last week', resolve: lastWeek },
  { label: 'This month', resolve: thisMonth },
  { label: 'Last month', resolve: lastMonth },
  { label: 'This year', resolve: thisYear },
]
/* oxlint-enable lingui/no-unlocalized-strings */

// A stored preset is stale by the next query, so re-resolve it by label; anything else passes through. exactEnd resolves
// it from the exact time, not the minute's start: the events lists read the activity API, whose queries skip the query
// cache, so there the floor would only hold back the newest minute. One reading serves the whole preset, so a rolling
// start keeps its length and a closed preset its end.
export const refreshTimeRange = (range: TimeRange | undefined, { exactEnd = false } = {}) => {
  if (!range?.label) return range
  const preset = TIME_RANGE_PRESETS.find(item => item.label === range.label)
  if (!preset) return range
  return fromPreset(preset, exactEnd ? new Date() : undefined)
}

const isSame = (a: Date, b: Date) => a.getTime() === b.getTime()

const NOON = new Date(2026, 0, 14, 12)

/** Whether a range is named after a period that ends now, as "Last 7 days" is. "Yesterday" ends with a day. */
export const runsToNow = ({ label }: TimeRange) => {
  const preset = TIME_RANGE_PRESETS.find(item => item.label === label)
  // A dashboard has names that aren't in that list, all of them for periods that end now.
  return preset ? isSame(preset.resolve(NOON).to, NOON) : label !== undefined
}

// A day of the browser's calendar, or the one that is `daysOn` later, as it starts in a zone.
const startIn = (timeZone: string, d: Date, daysOn = 0) =>
  civilToInstant(
    {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate() + daysOn,
      hour: 0,
      minute: 0,
      second: 0,
      ms: 0,
    },
    timeZone,
  )
const endIn = (timeZone: string, d: Date) => new Date(startIn(timeZone, d, 1).getTime() - 1)
// The day that a moment is on in a zone, as a day of the browser's calendar.
const dayIn = (timeZone: string, at: Date) => {
  const { year, month, day } = zonedCivil(at, timeZone)
  return new Date(year, month - 1, day)
}

/** A preset's dates as they stood at a moment, in a zone's days rather than the browser's. */
export const presetRangeAt = (label: string, at: Date, timeZone: string): TimeRange | undefined => {
  const preset = TIME_RANGE_PRESETS.find(item => item.label === label)
  // Hours are counted back from the moment, whatever the zone's clocks did meanwhile.
  if (!preset || preset === LAST_24_HOURS_PRESET) return preset && fromPreset(preset, at)
  // Every other one runs from the start of a day up to the moment, or to the end of a day. It finds those days in the
  // browser's calendar, so it gets the zone's day as if it were the browser's, at noon: the browser's clocks can skip
  // the hour that it is in the zone, and that would be another day.
  const { from, to } = preset.resolve(new Date(dayIn(timeZone, at).setHours(12)))
  const start = startIn(timeZone, from)
  return { from: start, to: isSame(to, endOfDay(to)) ? endIn(timeZone, to) : endingNow(start, at), label }
}

/** What was picked in the browser, in a zone's days: a preset's there, or the same whole days. Hours stay as they are. */
export const pickedRangeIn = (range: TimeRange, timeZone: string): TimeRange => {
  const { from, to, label } = range
  const preset = label ? presetRangeAt(label, presetNow(), timeZone) : undefined
  if (preset) return preset
  const isWholeDays = isSame(from, startOfDay(from)) && isSame(to, endOfDay(to))
  if (!isWholeDays) return range
  // The picker's longest range takes an hour more in a zone that has set its clocks back meanwhile.
  const days = { ...range, from: startIn(timeZone, from), to: endIn(timeZone, to) }
  return clampRange(days) ?? days
}

/** The way back, for a picker to show: a range that starts with a day of a zone, in the same days of the browser. */
export const inBrowserDays = (range: TimeRange, timeZone: string): TimeRange => {
  const first = dayIn(timeZone, range.from)
  if (!isSame(range.from, startIn(timeZone, first))) return range
  return { ...range, from: first, to: endOfDay(dayIn(timeZone, range.to)) }
}

// Named, not TIME_RANGE_PRESETS[0], so reordering the list can't move Insights' landing window. Labelled, so that window
// moves on with the clock when the page is opened as it was left.
export const DEFAULT_INSIGHTS_RANGE = () => fromPreset(LAST_7_DAYS_PRESET)

export const DEFAULT_DASHBOARD_TIME_RANGE_PRESET = TimeRangePreset.LAST_7_DAYS

// Each resolves with the name its chip shows: the dates would be the browser's days, which the tiles, counting in the
// project's zone, need not share.
const named = (range: TimeRange, label: string): TimeRange => ({ ...range, label })

/* oxlint-disable lingui/no-unlocalized-strings -- ids, which presetName words */
export const DASHBOARD_TIME_RANGE_PRESETS = [
  { label: msg`1 hour`, value: TimeRangePreset.LAST_1_HOUR, resolve: () => named(lastNHours(1), 'Last hour') },
  { label: msg`6 hours`, value: TimeRangePreset.LAST_6_HOURS, resolve: () => named(lastNHours(6), 'Last 6 hours') },
  { label: msg`1 day`, value: TimeRangePreset.LAST_24_HOURS, resolve: () => named(lastNHours(24), 'Last 24 hours') },
  { label: msg`1 week`, value: TimeRangePreset.LAST_7_DAYS, resolve: () => named(lastNDays(7), 'Last 7 days') },
  { label: msg`2 weeks`, value: TimeRangePreset.LAST_14_DAYS, resolve: () => named(lastNDays(14), 'Last 14 days') },
  { label: msg`1 month`, value: TimeRangePreset.LAST_30_DAYS, resolve: () => named(lastNDays(30), 'Last 30 days') },
  { label: msg`3 months`, value: TimeRangePreset.LAST_90_DAYS, resolve: () => named(lastNDays(90), 'Last 90 days') },
  { label: msg`6 months`, value: TimeRangePreset.LAST_180_DAYS, resolve: () => named(lastNDays(180), 'Last 180 days') },
  { label: msg`1 year`, value: TimeRangePreset.LAST_365_DAYS, resolve: () => named(lastNDays(365), 'Last 365 days') },
] as const
/* oxlint-enable lingui/no-unlocalized-strings */

// A range's label is also its id: query keys hold it, and refreshTimeRange finds a picker's preset by it. So it stays in
// English until shown. The dashboard list's own labels (`1 week`) are only text.
const PRESET_NAMES: Record<string, MessageDescriptor> = {
  'Last hour': msg`Last hour`,
  'Last 6 hours': msg`Last 6 hours`,
  'Last 24 hours': msg`Last 24 hours`,
  Today: msg`Today`,
  Yesterday: msg`Yesterday`,
  'Last 7 days': msg`Last 7 days`,
  'Last 14 days': msg`Last 14 days`,
  'Last 30 days': msg`Last 30 days`,
  'Last 90 days': msg`Last 90 days`,
  'Last 180 days': msg`Last 180 days`,
  'Last 365 days': msg`Last 365 days`,
  'Last 3 months': msg`Last 3 months`,
  'Last 6 months': msg`Last 6 months`,
  'Last 12 months': msg`Last 12 months`,
  'This week': msg`This week`,
  'Last week': msg`Last week`,
  'This month': msg`This month`,
  'Last month': msg`Last month`,
  'This year': msg`This year`,
}

export const presetName = (label: string) => (Object.hasOwn(PRESET_NAMES, label) ? i18n._(PRESET_NAMES[label]) : label)

export const isDashboardTimeRangePreset = (
  preset: TimeRangePreset | undefined,
): preset is (typeof DASHBOARD_TIME_RANGE_PRESETS)[number]['value'] =>
  preset !== undefined && DASHBOARD_TIME_RANGE_PRESETS.some(option => option.value === preset)

export const resolveDashboardTimeRangePreset = (
  preset: TimeRangePreset | undefined,
  fallback?: TimeRange,
): TimeRange => {
  const option = DASHBOARD_TIME_RANGE_PRESETS.find(item => item.value === preset)
  if (option) return option.resolve()
  if (fallback) return fallback
  return DASHBOARD_TIME_RANGE_PRESETS.find(item => item.value === DEFAULT_DASHBOARD_TIME_RANGE_PRESET)!.resolve()
}

// The browser's days, or a named zone's.
const calendarOf = (timeZone?: string) => {
  if (timeZone === undefined) return { write: formatLocal, startOfDay, endOfDay }
  const dayOf = (d: Date) => floorToZoneBucket(d, Granularity.DAY, timeZone)
  return {
    write: (d: Date, options: Intl.DateTimeFormatOptions) => dateFormat({ ...options, timeZone }).format(d),
    startOfDay: dayOf,
    endOfDay: (d: Date) => new Date((nextZoneBucket(dayOf(d), Granularity.DAY, timeZone) ?? d).getTime() - 1),
  }
}

export const fmtDate = (d: Date, timeZone?: string) => {
  const { write } = calendarOf(timeZone)
  const sameYear = write(d, { year: 'numeric' }) === write(new Date(), { year: 'numeric' })
  return write(d, { month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) })
}

export const fmtDateRange = (range: TimeRange, timeZone?: string) =>
  `${fmtDate(range.from, timeZone)} – ${fmtDate(range.to, timeZone)}`

const TWO_DAYS_MS = 48 * 60 * MINUTE_MS

// What the date chip says for a range without a preset's name. Its days alone would call 09:00 to 21:30 a whole day,
// so a range shorter than two days that isn't whole ones says its times too.
export const fmtChipRange = (range: TimeRange, timeZone?: string) => {
  const { from, to } = range
  const { write, startOfDay, endOfDay } = calendarOf(timeZone)
  const wholeDays = isSame(from, startOfDay(from)) && (isSame(to, startOfDay(to)) || isSame(to, endOfDay(to)))
  if (wholeDays || to.getTime() - from.getTime() >= TWO_DAYS_MS) return fmtDateRange(range, timeZone)
  // h23, since older browsers print midnight as 24:00 with hour12: false.
  const fmtClock = (d: Date) => write(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const fmtMoment = (d: Date) => {
    const day = fmtDate(d, timeZone)
    const clock = fmtClock(d)
    return t`${day}, ${clock}`
  }
  return `${fmtMoment(from)} – ${isSame(startOfDay(from), startOfDay(to)) ? fmtClock(to) : fmtMoment(to)}`
}

// Labelled so refreshTimeRange re-resolves it; rolling because 'This month' shrinks to hours on the 1st.
export const defaultRange = () => fromPreset(LAST_30_DAYS_PRESET)
