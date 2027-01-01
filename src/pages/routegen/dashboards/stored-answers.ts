import { type Timestamp, timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { errorReason } from '@/lib/rpc-error'
import { nextZoneBucket } from '@/lib/timezone'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

// Keep in step with tilecache.OldAfter in pug. Answers by minute are never stored, so never old.
const OLD_AFTER_MS = {
  [Granularity.UNSPECIFIED]: 0,
  [Granularity.MINUTE]: 0,
  [Granularity.HOUR]: 15 * MINUTE_MS,
  [Granularity.DAY]: HOUR_MS,
  [Granularity.WEEK]: 6 * HOUR_MS,
  [Granularity.MONTH]: 6 * HOUR_MS,
} as const satisfies Record<Granularity, number>

export const oldAfterMs = (granularity: Granularity) => OLD_AFTER_MS[granularity]

// The most max_age allows: any stored answer.
export const ANY_AGE_MS = 24 * HOUR_MS

// Runs to now: ends no more than 2 minutes ago, the slack the server reads as now.
export const endsNow = (to: Date) => Date.now() - to.getTime() <= 2 * MINUTE_MS

// When the request that made an answer came in, and when that makes it old, if ever.
export type AnswerAge = { computedAt: Date; oldAt?: Date; updating?: boolean }

// A window running to now is a day behind from the project's next midnight, however recent its answer.
export const answerAge = (
  computedAt: Timestamp | undefined,
  granularity: Granularity,
  live: boolean,
  timeZone: string,
) => {
  if (!computedAt) return undefined
  const at = timestampDate(computedAt)
  const oldAfter = oldAfterMs(granularity)
  if (!oldAfter) return { computedAt: at }
  const aged = at.getTime() + oldAfter
  const midnight = live ? nextZoneBucket(at, Granularity.DAY, timeZone) : null
  return { computedAt: at, oldAt: new Date(midnight ? Math.min(aged, midnight.getTime()) : aged) }
}

export const isOld = (age: AnswerAge | undefined, now = Date.now()) =>
  age?.oldAt !== undefined && now >= age.oldAt.getTime()

export const oldestAge = (ages: readonly (AnswerAge | undefined)[]) => {
  const shown = ages.filter(age => age !== undefined)
  if (shown.length === 0) return undefined
  const oldAts = shown.flatMap(age => (age.oldAt ? [age.oldAt.getTime()] : []))
  return {
    computedAt: new Date(Math.min(...shown.map(age => age.computedAt.getTime()))),
    oldAt: oldAts.length > 0 ? new Date(Math.min(...oldAts)) : undefined,
  }
}

// An old answer shows while a newer one is asked for, and stays up, its age in view, if that ask fails.
export const replaceIfOld = async <T extends { age?: AnswerAge }>(
  first: T,
  again: () => Promise<T>,
  { signal, show }: { signal: AbortSignal; show: (answer: T) => void },
) => {
  if (!isOld(first.age)) return first
  show(first)
  try {
    return await again()
  } catch (err) {
    // These are answers, not failures to wait out: a link no longer shared shows as gone, one with a new password asks
    // for it, and one whose dates are fixed now goes back to them.
    const gone = err instanceof ConnectError && err.code === Code.NotFound
    const reason = errorReason(err)
    if (signal.aborted || gone || reason === 'SHARE_PASSWORD_REQUIRED' || reason === 'SHARE_DATES_FIXED') throw err
    console.error('Query failed, so the old answer stays up:', err)
    return first
  }
}

// A board's stored answers. Its Refresh bumps refreshes, and each tile reports its oldest answer for the board's line.
export type StoredAnswers = {
  refreshes: number
  report: (tileId: string, computedAt: Date | undefined) => void
  // The board's range, and a tile's buckets, as the board's Refresh would leave them now, for the tile's own Refresh.
  refreshed: (tile: DashboardTile) => { range: TimeRange | undefined; granularity: Granularity | undefined }
}

export const withAnswerTime = (times: ReadonlyMap<string, number>, tileId: string, computedAt: Date | undefined) => {
  if (times.get(tileId) === computedAt?.getTime()) return times
  const next = new Map(times)
  if (computedAt) next.set(tileId, computedAt.getTime())
  else next.delete(tileId)
  return next
}
