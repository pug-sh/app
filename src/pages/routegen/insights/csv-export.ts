import { t } from '@lingui/core/macro'
import { Granularity, type RetentionSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { zoneOffsetMs } from '@/lib/timezone'
import { cohortShares, countColumns, retentionBuckets } from './charts/retention-buckets'
import type { ChartPoint } from './charts/types'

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
  breakdowns: readonly string[],
  granularity: Granularity,
  timeZone: string,
  coveredRange?: TimeRange,
) => {
  const cohorts = series.flatMap(entry => entry.cohorts)
  const buckets = retentionBuckets(cohorts, granularity, timeZone, coveredRange)
  const columns = countColumns(cohorts, buckets)
  return csv(
    (function* () {
      yield [
        t`Cohort`,
        t`Total profiles`,
        ...breakdowns,
        ...Array.from({ length: columns }, (_, offset) => (offset === 0 ? t`Start (%)` : t`Period ${offset} (%)`)),
      ]
      for (const entry of series) {
        for (const cohort of entry.cohorts) {
          const date = new Date(cohort.cohort)
          const label = Number.isNaN(date.getTime()) ? cohort.cohort : bucketDate(date, granularity, timeZone)
          const shares = cohortShares(cohort, buckets)
          yield [
            label,
            Math.max(0, Math.round(cohort.cohortSize)),
            ...breakdowns.map(property => entry.breakdown[property]),
            ...Array.from({ length: columns }, (_, column) => shares[column]?.share),
          ]
        }
      }
    })(),
  )
}
