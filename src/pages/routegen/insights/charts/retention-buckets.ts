import type { DataPoint, Granularity, RetentionCohort } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { tsToDate } from '@/lib/timestamp'
import { endsPartway } from '../analysis'
import { fillBucketGrid } from '../helpers'
import { shareTop } from '../retention-totals'
import { formatTooltipDate } from './helpers'

export type RetentionBucket = { start: number; name: string; over: boolean }

const instantOf = ({ time }: DataPoint) => tsToDate(time)?.getTime() ?? Number.NaN

const shareOf = ({ value }: DataPoint) => Math.max(0, Math.min(100, value || 0))

// One grid for all of an answer's tables: a year by day would take 67,000 steps of the calendar, cohort by cohort.
export const retentionBuckets = (
  cohorts: readonly RetentionCohort[],
  granularity: Granularity,
  timeZone: string,
  coveredRange: TimeRange | undefined,
) => {
  const known = new Set(cohorts.flatMap(({ cohort, points }) => [Date.parse(cohort), ...points.map(instantOf)]))
  const instants = [...known].filter(instant => !Number.isNaN(instant)).sort((a, b) => a - b)
  if (instants.length === 0) return []
  // A picked range runs to the end of its last day, which may not have happened yet.
  const end = Math.min(coveredRange?.to.getTime() ?? Number.NEGATIVE_INFINITY, Date.now())
  return fillBucketGrid(instants, granularity, timeZone, end).map(start => {
    const date = new Date(start)
    return {
      start,
      name: formatTooltipDate(date, granularity, timeZone),
      over: !endsPartway(date, granularity, timeZone, coveredRange),
    }
  })
}

// A column for each bucket since the table's earliest cohort.
export const countColumns = (cohorts: readonly RetentionCohort[], buckets: readonly RetentionBucket[]) => {
  const starts = cohorts.map(({ cohort }) => Date.parse(cohort))
  return buckets.filter(({ start }) => starts.some(first => start >= first)).length
}

// A cohort's percentage in each bucket from its own on. Where nobody came back the server sends no point, or a 0 that
// only keeps the cohort listed. A bucket that is over then reads 0, and any other has no value yet.
export const cohortShares = ({ cohort, points }: RetentionCohort, buckets: readonly RetentionBucket[]) => {
  const first = Date.parse(cohort)
  const shares = new Map(points.map(point => [instantOf(point), shareOf(point)]))
  return buckets
    .filter(({ start }) => start >= first)
    .map(({ start, name, over }) => {
      const share = shares.get(start) ?? 0
      return over || share > 0 ? { name, share } : undefined
    })
}

export const topShare = (cohorts: readonly RetentionCohort[]) =>
  shareTop(
    cohorts.flatMap(({ cohort, cohortSize: people, points }) => {
      const first = Date.parse(cohort)
      return points.map(point => ({ share: shareOf(point), people, atStart: instantOf(point) <= first }))
    }),
  )
