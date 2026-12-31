import { create } from '@bufbuild/protobuf'
import { type Duration, DurationSchema } from '@bufbuild/protobuf/wkt'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { formatSpan } from '@/lib/intl'
import { isQueryable } from '@/lib/query-limits'

export type FunnelOptions = {
  conversionWindow: Duration | undefined
  includeStepTiming: boolean
  // The property that a person counts once per, such as the ID of each try. The server takes one at most. Without it a
  // person counts once, however often they try.
  sameProperties: string[]
  // Draws the conversion rate of each day, or other bar, as a line.
  includePoints: boolean
}

// Protobuf Duration's upper bound. The funnel only takes positive whole seconds.
const MAX_DURATION_SECONDS = 315_576_000_000n

export const conversionWindowFromSeconds = (seconds: bigint) =>
  seconds > 0n && seconds <= MAX_DURATION_SECONDS ? create(DurationSchema, { seconds }) : undefined

export const readConversionWindow = (seconds: string) =>
  /^\d{1,12}$/.test(seconds) ? conversionWindowFromSeconds(BigInt(seconds)) : undefined

export const readSameProperties = (property: string) => (isQueryable(property) ? [property] : undefined)

const UNITS = [
  { unit: 'day', seconds: 86_400 },
  { unit: 'hour', seconds: 3_600 },
  { unit: 'minute', seconds: 60 },
] as const

/** A limit in the largest unit that it fills: `7 days`, `36 hours`. */
export const limitText = (seconds: number) => {
  const whole = UNITS.find(unit => seconds % unit.seconds === 0)
  return whole ? formatSpan(seconds / whole.seconds, whole.unit) : formatSpan(seconds, 'second')
}

/* oxlint-disable lingui/no-unlocalized-strings -- ids of presets, which presetName words */
const GROWING_PERIODS: ReadonlyMap<string | undefined, bigint> = new Map([
  ['This week', 86_400n],
  ['This month', 604_800n],
  ['This year', 604_800n],
])
/* oxlint-enable lingui/no-unlocalized-strings */

/**
 * How long everybody gets to convert in a period that still grows, where nobody picked it: as long as in all of it. The
 * server fits the limit to the dates so far, so in the middle of a month it would go from a day to a week.
 */
export const wholePeriodLimit = (range: TimeRange | undefined) =>
  conversionWindowFromSeconds(GROWING_PERIODS.get(range?.label) ?? 0n)

/** The query of a tile, with that limit. A picked one stands. */
export const withWholeLimit = (spec: InsightQuerySpec, range: TimeRange | undefined): InsightQuerySpec =>
  spec.includePoints && !spec.conversionWindow ? { ...spec, conversionWindow: wholePeriodLimit(range) } : spec

export const durationSeconds = (duration?: Duration) =>
  duration && Number(duration.seconds) + duration.nanos / 1_000_000_000
