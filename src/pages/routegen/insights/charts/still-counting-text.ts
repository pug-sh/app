import { t } from '@lingui/core/macro'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { floorToZoneBucket } from '@/lib/timezone'
import type { OpenEnd } from '../still-counting'
import { fmtDay, fmtInZone } from './helpers'

const MINUTE_MS = 60_000

// What a whole minute is called. Where it ends a day, only the day is named.
const wordsFor = (minute: Date, timeZone: string, now: Date) => {
  const day = fmtDay(new Date(minute.getTime() - 1), timeZone, now)
  const endsDay = floorToZoneBucket(minute, Granularity.DAY, timeZone).getTime() === minute.getTime()
  return {
    day,
    isToday: day === fmtDay(now, timeZone, now),
    clock: endsDay ? undefined : fmtInZone(minute, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  }
}

/** Until when a number can still rise, in the project's zone. */
export const stillCountingText = (end: Date, timeZone: string, now = new Date()) => {
  const minute = new Date(Math.ceil(end.getTime() / MINUTE_MS) * MINUTE_MS)
  const { day, isToday, clock } = wordsFor(minute, timeZone, now)
  if (!clock) return isToday ? t`Still counting until midnight` : t`Still counting until ${day}`
  return isToday ? t`Still counting until ${clock}` : t`Still counting until ${day}, ${clock}`
}

/** Up to when a number counts that isn't rising here any more, though its bucket has more. */
export const countedUntilText = (to: Date, timeZone: string, now = new Date()) => {
  // A day picked in the calendar ends 1 ms before the next one starts.
  const minute = new Date(Math.floor((to.getTime() + 1) / MINUTE_MS) * MINUTE_MS)
  const { day, isToday, clock } = wordsFor(minute, timeZone, now)
  if (!clock) return t`Counted until ${day}`
  return isToday ? t`Counted until ${clock}` : t`Counted until ${day}, ${clock}`
}

/** What the hover says of a bucket that wasn't over. A page left open or a stored answer can be older than its end. */
export const openBucketText = ({ to, endOf }: OpenEnd, index: number, timeZone: string, now = new Date()) => {
  const end = endOf(index)
  return end > now ? stillCountingText(end, timeZone, now) : countedUntilText(to, timeZone, now)
}
