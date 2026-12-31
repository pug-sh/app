import type { TimeRange } from '@/components/date-range-picker'
import { runsToNow } from '@/lib/date-presets'
import { BUCKET_ENDED_MS } from './analysis'

/** The dates that an answer is for, and when it was made. */
export type Counted = { range: TimeRange; at: Date }

/** The buckets at the end of a chart that weren't over when they were counted. */
export type OpenEnd = {
  dates: readonly Date[]
  // The first of them, by its place in `dates`.
  from: number
  // The last moment that was counted.
  to: Date
  // When the number of each is its last.
  endOf: (index: number) => Date
}

export const openEnd = (
  dates: readonly Date[],
  counted: Counted | undefined,
  bucketEnd: (start: Date) => Date | null,
): OpenEnd | undefined => {
  if (!counted) return undefined
  const { range, at } = counted
  const to = range.to < at ? range.to : at
  // "Last 24 hours" lacks what came after it was picked, even if it was asked again an hour later. Dates that are over
  // lack nothing, so with those only a bucket that hadn't ended yet is open.
  const goesOn = runsToNow(range)
  const known = goesOn ? to : at
  const endOf = (index: number) => bucketEnd(dates[index]) ?? dates[index]
  const from = dates.findIndex((_, index) => endOf(index).getTime() - known.getTime() > BUCKET_ENDED_MS)
  if (from < 0) return undefined
  return {
    dates,
    from,
    to,
    endOf: index => {
      const end = endOf(index)
      return goesOn || end < range.to ? end : range.to
    },
  }
}
