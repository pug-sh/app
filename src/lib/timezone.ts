import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { dateFormat } from './intl'

// The proto rule on every zone field: a zone outside it fails the request.
export const SENDABLE_ZONE = /^[A-Za-z0-9_+/-]{0,64}$/

// Browser IANA zone, e.g. "Asia/Kolkata", or '' (UTC to the server) when the engine has none or reports
// an offset instead, as V8 does under TZ=GMT.
export const browserTimezone = () => {
  try {
    // oxlint-disable-next-line pug/format-in-one-place -- asks for the browser's zone
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
    return SENDABLE_ZONE.test(zone) ? zone : ''
  } catch (err) {
    // Distinguish a real Intl failure from the expected legacy-engine case; '' = UTC.
    console.warn('browserTimezone: could not resolve browser zone, defaulting to UTC', err)
    return ''
  }
}

// The browser reports UTC as 'UTC', the server stores it as 'Etc/UTC', and older projects hold ''.
export const isUtcZone = (zone: string | undefined) => !zone || zone === 'UTC' || zone === 'Etc/UTC'

// The zone, or UTC in place of one this browser doesn't know, such as one newer than it. Intl throws on those.
export const knownZone = (timeZone: string) => {
  try {
    dateFormat({ timeZone })
    return timeZone
  } catch {
    return 'UTC'
  }
}

// Full IANA list for the settings picker. Empty array on engines without
// Intl.supportedValuesOf, where the caller falls back to a free-text input.
export const supportedTimezones = () => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch (err) {
    console.warn('supportedTimezones: Intl.supportedValuesOf unavailable, falling back to free-text input', err)
    return []
  }
}

// --- Bucket-boundary alignment -------------------------------------------------
//
// The server buckets day/week/month (and fractional-offset hour) boundaries in the
// project's reporting zone. When the FE sends a window whose `from` lands mid-bucket
// (e.g. browser-local midnight while the project zone is different), the first bucket
// is a partial slice and renders as a "dip" at the left edge of the chart. Flooring
// `from` to the bucket start *in the project zone* makes that first bucket complete.

// Constructing a DateTimeFormat costs far more than formatting with one, and charts call this per bucket.
const partsFormatters = new Map<string, Intl.DateTimeFormat>()

// Civil wall-clock parts of `instant` as seen in `timeZone`.
const zonedParts = (timeZone: string, instant: Date) => {
  let dtf = partsFormatters.get(timeZone)
  if (!dtf) {
    // oxlint-disable-next-line pug/format-in-one-place -- read for its numbers, never shown
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    partsFormatters.set(timeZone, dtf)
  }
  const out: Record<string, number> = {}
  for (const part of dtf.formatToParts(instant)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value)
  }
  // h23 can surface hour 24 at midnight on some engines, so normalize to 0.
  if (out.hour === 24) out.hour = 0
  return out
}

// `timeZone`'s offset from UTC (ms) at `instant`. Positive = ahead of UTC.
export const zoneOffsetMs = (timeZone: string, instant: Date) => {
  const p = zonedParts(timeZone, instant)
  // The parts stop at the second. Without the milliseconds, civilToInstant puts the last moment of a day in the next.
  const ms = instant.getMilliseconds()
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms) - instant.getTime()
}

// A wall-clock time in some zone. Month is 1-12, matching zonedParts.
export interface ZonedCivil {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  ms: number
}

// Use instead of the local getters when a decision is about the calendar, not the instant.
export const zonedCivil = (instant: Date, timeZone: string): ZonedCivil => {
  const p = zonedParts(timeZone, instant)
  // Every IANA offset is a whole number of minutes, so sub-second is zone-invariant.
  return { ...p, ms: instant.getMilliseconds() } as ZonedCivil
}

// Refines the offset once so it stays correct across a DST boundary.
export const civilToInstant = (c: ZonedCivil, timeZone: string) => {
  const guess = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second, c.ms)
  const refined = zoneOffsetMs(timeZone, new Date(guess - zoneOffsetMs(timeZone, new Date(guess))))
  // A time the clocks skip has neither offset around it. The one from before the change, the smaller, lands it after:
  // a day without a midnight then starts at its first hour, as ClickHouse has it.
  const landed = zoneOffsetMs(timeZone, new Date(guess - refined))
  return new Date(guess - Math.min(refined, landed))
}

const midnightOf = (timeZone: string, year: number, month: number, day: number) =>
  civilToInstant({ year, month, day, hour: 0, minute: 0, second: 0, ms: 0 }, timeZone)

// 0 is Sunday. It goes by the calendar, so the civil date is enough.
const weekdayOf = ({ year, month, day }: Record<string, number>) => new Date(Date.UTC(year, month - 1, day)).getUTCDay()
const MONDAY = 1

// Floor `instant` to the start of its bucket at `granularity`, computed in `timeZone`,
// matching the server's ClickHouse bucket functions (a week starts on Monday, per
// toMonday). HOUR also aligns in-zone, which matters for fractional-offset zones
// (e.g. IST's :30 boundary). A bad zone throws in Intl: return the instant
// unchanged (the server falls back to UTC). `weekStart` is a start of the server's
// own weeks, where those may be on another weekday.
export const floorToZoneBucket = (
  instant: Date,
  granularity: Granularity,
  timeZone: string,
  weekStart?: Date,
): Date => {
  try {
    const p = zonedParts(timeZone, instant)
    // By how much of it has passed, not by its name: two hours share one when the clocks go back.
    if (granularity === Granularity.HOUR) {
      return new Date(instant.getTime() - (p.minute * 60 + p.second) * 1000 - instant.getMilliseconds())
    }
    if (granularity === Granularity.MONTH) return midnightOf(timeZone, p.year, p.month, 1)
    if (granularity === Granularity.WEEK) {
      const firstDay = weekStart ? weekdayOf(zonedParts(timeZone, weekStart)) : MONDAY
      return midnightOf(timeZone, p.year, p.month, p.day - ((weekdayOf(p) - firstDay + 7) % 7))
    }
    if (granularity === Granularity.DAY) return midnightOf(timeZone, p.year, p.month, p.day)
    // MINUTE / UNSPECIFIED / anything else: don't second-guess the boundary.
    return instant
  } catch {
    return instant
  }
}

// Start of the bucket after `instant`'s, at `granularity` in `timeZone`. Day/week/month step the
// civil calendar so DST days and uneven months stay on the server's toStartOf* boundaries; hour/
// minute step a fixed span. Null when there's no fixed step (Auto/unknown); callers leave the axis.
export const nextZoneBucket = (instant: Date, granularity: Granularity, timeZone: string): Date | null => {
  if (granularity === Granularity.MINUTE) return new Date(instant.getTime() + 60_000)
  if (granularity === Granularity.HOUR) return new Date(instant.getTime() + 60 * 60_000)
  try {
    const c = zonedCivil(instant, timeZone)
    // civilToInstant's Date.UTC normalizes overflow, so day+7 / month+1 roll over.
    const midnight = { hour: 0, minute: 0, second: 0, ms: 0 }
    if (granularity === Granularity.DAY) return civilToInstant({ ...c, ...midnight, day: c.day + 1 }, timeZone)
    if (granularity === Granularity.WEEK) return civilToInstant({ ...c, ...midnight, day: c.day + 7 }, timeZone)
    if (granularity === Granularity.MONTH)
      return civilToInstant({ ...c, ...midnight, day: 1, month: c.month + 1 }, timeZone)
    return null
  } catch {
    return null
  }
}
