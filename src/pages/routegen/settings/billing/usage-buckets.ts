import { sum } from 'd3-array'
import type { ChartPoint } from '../../insights/charts/types'
import type { OpenEnd } from '../../insights/still-counting'

export const DAY_MS = 24 * 60 * 60 * 1000

/** Whole UTC days, up to but not including `to`. */
export type UsageBucket = { from: Date; to: Date }

// The meter keeps about this many days (backend cron/usage), a few less than a request can ask for.
const KEPT_MS = 390 * DAY_MS

// The month's last day where it has no such day.
const dayOfMonth = (year: number, month: number, day: number) => {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, last)))
}

// On which day of the month periods begin. One that begins on its month's last day can belong to a later day, which that
// month doesn't have. Of two months in a row one has 31 days, so there the period's end tells.
const billingDay = ({ from, to }: UsageBucket) => {
  const first = from.getUTCDate()
  const isMonthsLast = new Date(from.getTime() + DAY_MS).getUTCDate() === 1
  return isMonthsLast ? Math.max(first, to.getUTCDate()) : first
}

/**
 * The running billing period or month after the whole ones before it, `count` in all or as many as are kept. The earlier
 * ones are worked out, since the server sends the running one alone. Where a late payment moved the billing day, the real
 * ones began on another.
 */
export const bucketsUpTo = (running: UsageBucket, count: number): UsageBucket[] => {
  const { from, to } = running
  const day = billingDay(running)
  const starts = Array.from({ length: count }, (_, i) =>
    dayOfMonth(from.getUTCFullYear(), from.getUTCMonth() + 1 - count + i, day),
  )
  const oldest = Math.min(from.getTime(), to.getTime() - KEPT_MS)
  return starts
    .map((start, i) => ({ from: start, to: starts[i + 1] ?? to }))
    .filter(bucket => bucket.from.getTime() >= oldest)
}

export const monthAt = (now = new Date()): UsageBucket => {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()]
  return { from: dayOfMonth(year, month, 1), to: dayOfMonth(year, month + 1, 1) }
}

/**
 * Each bucket's days added up. One without a counted day has no number. Neither has one that was over before the first day
 * with events, since nothing says whether the organization was there yet.
 */
export const sumInto = (buckets: readonly UsageBucket[], days: readonly ChartPoint[], firstDay: number): ChartPoint[] =>
  buckets.map(({ from, to }) => {
    const counted = days.filter(({ date, pending }) => !pending && date >= from && date < to)
    const values = days[0]?.values.map((_, si) => sum(counted, day => day.values[si])) ?? []
    return { date: from, values, pending: counted.length === 0 || to.getTime() <= firstDay }
  })

/** The buckets that weren't over when the meter last ran. */
export const openBuckets = (buckets: readonly UsageBucket[], meteredAt: Date): OpenEnd | undefined => {
  const first = buckets.findIndex(({ to }) => to > meteredAt)
  if (first < 0) return undefined
  return { dates: buckets.map(({ from }) => from), from: first, to: meteredAt, endOf: index => buckets[index].to }
}
