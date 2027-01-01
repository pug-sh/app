import { plural, select, t } from '@lingui/core/macro'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { last3MonthsRange } from '@/lib/date-presets'
import { floorToZoneBucket } from '@/lib/timezone'
import { fmtDay, fmtInZone } from './charts/helpers'

// What a funnel over time calls one of its buckets.
const unitOf = (granularity: Granularity) => {
  if (granularity === Granularity.HOUR) return 'hour'
  if (granularity === Granularity.WEEK) return 'week'
  return granularity === Granularity.MONTH ? 'month' : 'day'
}

/** Under the settings: what one point counts. */
export const eachText = (limit: string, granularity: Granularity) =>
  select(unitOf(granularity), {
    hour: `Each hour counts by itself, and everyone gets ${limit} to convert.`,
    week: `Each week counts by itself, and everyone gets ${limit} to convert.`,
    month: `Each month counts by itself, and everyone gets ${limit} to convert.`,
    other: `Each day counts by itself, and everyone gets ${limit} to convert.`,
  })

/** After it, why the line lies below the funnel's own rate. Not where a person can count more than once. */
export const onceText = () => t`The funnel counts a person once over all the dates.`

/** Why there has to be a limit. */
export const sameTimeText = (granularity: Granularity) =>
  select(unitOf(granularity), {
    hour: 'Every hour needs the same time to convert',
    week: 'Every week needs the same time to convert',
    month: 'Every month needs the same time to convert',
    other: 'Every day needs the same time to convert',
  })

/** On a button over one of them, for the funnel of only those dates. */
export const bucketFunnelText = (granularity: Granularity) =>
  select(unitOf(granularity), {
    hour: "This hour's funnel",
    week: "This week's funnel",
    month: "This month's funnel",
    other: "This day's funnel",
  })

/** Beside the rate that everybody comes to together. */
export const averageText = (granularity: Granularity) =>
  select(unitOf(granularity), {
    hour: 'in an average hour',
    week: 'in an average week',
    month: 'in an average month',
    other: 'on an average day',
  })

/** What the numbers in a list of parts are of. */
export const finalText = (dates: string, count: number, granularity: Granularity) =>
  t`${dates}, ${select(unitOf(granularity), {
    hour: plural(count, { one: 'the hour that is final', other: 'the hours that are final' }),
    week: plural(count, { one: 'the week that is final', other: 'the weeks that are final' }),
    month: plural(count, { one: 'the month that is final', other: 'the months that are final' }),
    other: plural(count, { one: 'the day that is final', other: 'the days that are final' }),
  })}`

/** In place of the figures while everybody still has time left. `limit` is how long they have, in words. */
export const noneFinalText = (limit: string, granularity: Granularity) =>
  select(unitOf(granularity), {
    hour: `No hour has had its ${limit} yet`,
    week: `No week has had its ${limit} yet`,
    month: `No month has had its ${limit} yet`,
    other: `No day has had its ${limit} yet`,
  })

const MINUTE_MS = 60_000

/** Below it, from when on there are figures. */
export const firstFinalText = (end: Date, timeZone: string, now = new Date()) => {
  const minute = new Date(Math.ceil(end.getTime() / MINUTE_MS) * MINUTE_MS)
  const day = fmtDay(minute, timeZone, now)
  if (floorToZoneBucket(minute, Granularity.DAY, timeZone).getTime() === minute.getTime()) {
    return t`The first one is final on ${day}. Until then the whole line can still rise.`
  }
  const clock = fmtInZone(minute, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return day === fmtDay(now, timeZone, now)
    ? t`The first one is final at ${clock}. Until then the whole line can still rise.`
    : t`The first one is final on ${day} at ${clock}. Until then the whole line can still rise.`
}

/** Beside it, what would make one final. */
export const giveText = (limit: string) => t`Give everyone ${limit}`
export const showText = ({ label }: TimeRange) =>
  label === last3MonthsRange().label ? t`Show the last 3 months` : t`Show the last 30 days`

/** Beside a part whose line jumps by chance alone. `ofPeople` is false where a person can count more than once. */
export const quietText = (count: number, granularity: Granularity, ofPeople: boolean) => {
  const unit = unitOf(granularity)
  return ofPeople
    ? select(unit, {
        hour: plural(count, {
          one: 'about # person an hour, so its line jumps',
          other: 'about # people an hour, so its line jumps',
        }),
        week: plural(count, {
          one: 'about # person a week, so its line jumps',
          other: 'about # people a week, so its line jumps',
        }),
        month: plural(count, {
          one: 'about # person a month, so its line jumps',
          other: 'about # people a month, so its line jumps',
        }),
        other: plural(count, {
          one: 'about # person a day, so its line jumps',
          other: 'about # people a day, so its line jumps',
        }),
      })
    : select(unit, {
        hour: plural(count, { other: 'about # an hour, so its line jumps' }),
        week: plural(count, { other: 'about # a week, so its line jumps' }),
        month: plural(count, { other: 'about # a month, so its line jumps' }),
        other: plural(count, { other: 'about # a day, so its line jumps' }),
      })
}

/** In place of a line without a single point. */
export const noLineText = (fewest: number, granularity: Granularity, ofPeople: boolean) => {
  const unit = unitOf(granularity)
  return ofPeople
    ? select(unit, {
        hour: `Too few people an hour for a line: a point needs ${fewest}`,
        week: `Too few people a week for a line: a point needs ${fewest}`,
        month: `Too few people a month for a line: a point needs ${fewest}`,
        other: `Too few people a day for a line: a point needs ${fewest}`,
      })
    : select(unit, {
        hour: `Too few an hour for a line: a point needs ${fewest}`,
        week: `Too few a week for a line: a point needs ${fewest}`,
        month: `Too few a month for a line: a point needs ${fewest}`,
        other: `Too few a day for a line: a point needs ${fewest}`,
      })
}
