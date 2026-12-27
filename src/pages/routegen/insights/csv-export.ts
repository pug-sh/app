import { t } from '@lingui/core/macro'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  RetentionMeasure,
  type RetentionSeries,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { zoneOffsetMs } from '@/lib/timezone'
import { cohortShares, countColumns, retentionBuckets } from './charts/retention-buckets'
import type { ChartPoint } from './charts/types'
import { rangeName } from './retention-days'
import { hasValues, rowHead, totalsMeasure } from './retention-totals'

type Cell = string | number | undefined

const csvCell = (value: Cell) => {
  if (value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  // Event names and breakdown values can come from customers. Keep spreadsheet formulas as text.
  const text = /^(\s*[=+\-@]|[\t\r\n])/.test(value) ? `'${value}` : value
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const csv = (rows: Iterable<readonly Cell[]>) => {
  const parts = ['\uFEFF']
  for (const row of rows) parts.push(`${row.map(csvCell).join(',')}\r\n`)
  return new Blob(parts, { type: 'text/csv;charset=utf-8' })
}

const bucketDate = (date: Date, granularity: Granularity, timeZone: string) => {
  const offset = zoneOffsetMs(timeZone, date)
  const local = new Date(date.getTime() + offset).toISOString()
  if (granularity !== Granularity.HOUR && granularity !== Granularity.MINUTE) return local.slice(0, 10)
  // Keep the offset to distinguish repeated local hours when the clocks go back.
  if (offset === 0) return local
  const minutes = Math.abs(Math.round(offset / 60_000))
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0')
  const remaining = String(minutes % 60).padStart(2, '0')
  return `${local.slice(0, -1)}${offset < 0 ? '-' : '+'}${hours}:${remaining}`
}

export const trendsCsv = (
  data: readonly ChartPoint[],
  names: readonly string[],
  granularity: Granularity,
  timeZone: string,
) =>
  csv(
    (function* () {
      yield [t`Date`, ...names]
      for (const point of data) yield [bucketDate(point.date, granularity, timeZone), ...point.values]
    })(),
  )

export const retentionCsv = (
  series: readonly RetentionSeries[],
  spec: InsightQuerySpec,
  granularity: Granularity,
  timeZone: string,
  coveredRange?: TimeRange,
) => {
  const breakdowns = spec.breakdowns.map(({ property }) => property)
  const cohorts = series.flatMap(entry => entry.cohorts)
  const buckets = retentionBuckets(cohorts, granularity, timeZone, coveredRange)
  const byPosition = hasValues(spec)
  const measure = totalsMeasure(spec)
  const ranges = spec.retentionDayRanges.map(rangeName)
  const columns = byPosition
    ? ranges.length || Math.max(0, ...cohorts.map(({ values }) => values.length))
    : countColumns(cohorts, buckets)
  const ofSpend = measure === RetentionMeasure.RETURN_ON_SPEND
  const isShare =
    !measure ||
    ofSpend ||
    (measure === RetentionMeasure.PER_PERSON && spec.events[1]?.aggregation === AggregationType.UNIQUE_USERS)
  const head = (offset: number) => {
    const range = ranges[offset]
    if (range) return isShare ? t`${range} (%)` : range
    if (isShare) return offset === 0 ? t`Start (%)` : t`Period ${offset} (%)`
    return offset === 0 ? t`Start` : t`Period ${offset}`
  }
  return csv(
    (function* () {
      yield [
        rowHead(granularity),
        t({ context: 'how many', message: 'People' }),
        ...(ofSpend ? [t`Divided by`] : []),
        ...breakdowns,
        ...Array.from({ length: columns }, (_, offset) => head(offset)),
      ]
      for (const entry of series) {
        for (const cohort of entry.cohorts) {
          const date = new Date(cohort.cohort)
          const label = Number.isNaN(date.getTime()) ? cohort.cohort : bucketDate(date, granularity, timeZone)
          const { convertedPersonCounts: did } = cohort
          const values = byPosition
            ? cohort.values.map((value, i) => (did[i] === 0n ? undefined : value))
            : cohortShares(cohort, buckets).map(cell => cell?.share)
          yield [
            label,
            Math.max(0, Math.round(cohort.cohortSize)),
            ...(ofSpend ? [cohort.spend] : []),
            ...breakdowns.map(property => entry.breakdown[property]),
            ...Array.from({ length: columns }, (_, column) => values[column]),
          ]
        }
      }
    })(),
  )
}
