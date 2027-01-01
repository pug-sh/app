import { t } from '@lingui/core/macro'
import { trackEvent } from '@/analytics/pug'
import {
  AggregationType,
  Granularity,
  type HowOftenResult,
  type InsightQuerySpec,
  type MapQuery,
  type NewAndLostResult,
  RetentionMeasure,
  type RetentionSeries,
  type TopKQuery,
  TopKQuery_Dimension,
  type TopKRow,
  type WeekdayHourResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { CountryActivity } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import { downloadBlob } from '@/lib/capture-chart'
import { formatCountryName } from '@/lib/location'
import { randomId } from '@/lib/random-id'
import { zoneOffsetMs } from '@/lib/timezone'
import { resolveIdentity } from '../profiles/_identity'
import type { FunnelSeriesData } from './charts/funnel-chart'
import { cohortShares, countColumns, retentionBuckets } from './charts/retention-buckets'
import type { ChartPoint } from './charts/types'
import { aggregations } from './constants'
import { durationSeconds } from './funnel-options'
import type { OverTime } from './funnel-points'
import { othersLabel, stepRates } from './helpers'
import { howOften } from './how-often'
import type { NestedPart } from './nested-totals'
import { barsOf, groupNames, PEOPLE_GROUPS } from './new-and-lost'
import { rangeName } from './retention-days'
import { hasValues, rowHead, totalsMeasure } from './retention-totals'
import { topKShareInfo, topKValueLabel } from './top-k'
import type { SankeyChartData } from './user-flow'
import { weekdayHour, weekdayName } from './weekday-hour'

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

/** Saves a chart's file and counts it. Each download is an export of its own. */
export const downloadCsv = ({ name, write }: { name: string; write: () => Blob }) => {
  downloadBlob(write(), name)
  trackEvent('export_completed', { exportId: randomId(), exportType: 'csv' })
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

/** A row for each part and bucket. Those that aren't final can still get more people through the funnel. */
export const overTimeCsv = (
  { dates, final, from, lines }: Pick<OverTime, 'dates' | 'final' | 'from' | 'lines'>,
  breakdowns: readonly string[],
  granularity: Granularity,
  timeZone: string,
) =>
  csv(
    (function* () {
      yield [
        t`Date`,
        ...breakdowns,
        from ? t`Got to ${from}` : t({ context: 'how many began a funnel', message: 'Started' }),
        t({ context: 'how many got through a funnel', message: 'Completed' }),
        t`Conversion (%)`,
        t`Final`,
      ]
      for (const { breakdown, started, converted } of lines) {
        const split = breakdowns.map(property => breakdown[property])
        for (const [i, date] of dates.entries()) {
          yield [
            bucketDate(date, granularity, timeZone),
            ...split,
            started[i],
            converted[i],
            (converted[i] / started[i]) * 100,
            i < final ? t`Yes` : t`No`,
          ]
        }
      }
    })(),
  )

export const funnelCsv = (
  series: readonly Omit<FunnelSeriesData, 'color'>[],
  breakdowns: readonly string[],
  // What it counted once per, where that isn't a person.
  property?: string,
) =>
  csv(
    (function* () {
      const hasTiming = series.some(({ steps }) => steps.slice(1).some(({ timing }) => timing))
      yield [
        ...breakdowns,
        t`Step`,
        t`Event`,
        property ? t`Counted once per ${property}` : t({ context: 'how many', message: 'People' }),
        t`From start (%)`,
        t`From previous (%)`,
        ...(hasTiming ? [t`Average time (s)`, t`Median time (s)`, t`95th-percentile time (s)`] : []),
      ]
      for (const { label, breakdown, neverGotTo, firstStep = 1, steps } of series) {
        // An empty cell would say that they came without a value.
        const split = breakdowns.map(property => (neverGotTo ? label : breakdown?.[property]))
        for (const [i, { name, count, timing }] of steps.entries()) {
          const { fromStart, fromPrevious } = stepRates(steps, i)
          const durations = i > 0 && count > 0 ? timing : undefined
          yield [
            ...split,
            firstStep + i,
            name,
            count,
            fromStart,
            fromPrevious,
            ...(hasTiming ? [durations?.avg, durations?.median, durations?.p95].map(durationSeconds) : []),
          ]
        }
      }
    })(),
  )

export const userFlowCsv = ({ nodes, links, path }: SankeyChartData) => {
  const isOfPeople = path !== undefined && path.form !== 'start'
  const step = (node: number) => nodes[node].stepDepth + 1
  return csv(
    (function* () {
      yield [
        t`From step`,
        t({ context: 'where people came from in a user flow', message: 'From' }),
        t`To step`,
        t({ context: 'where people went in a user flow', message: 'To' }),
        isOfPeople ? t({ context: 'how many', message: 'People' }) : t`Sessions`,
      ]
      // The largest of each step stays first, as the server sends them.
      for (const { source, target, sourceName, targetName, value } of links.toSorted(
        (a, b) => step(a.source) - step(b.source),
      )) {
        yield [step(source), sourceName, step(target), targetName, value]
      }
    })(),
  )
}

export const howOftenCsv = (result: HowOftenResult, { events: [counted] }: InsightQuerySpec) => {
  const summed = counted?.aggregation === AggregationType.SUM
  const { bars } = howOften(result, { summed })
  return csv(
    (function* () {
      yield [
        t({ context: 'the first number of a range', message: 'From' }),
        // A range of times holds its last number. One of sums ends before it.
        summed
          ? t({ context: 'the number that a range ends before', message: 'Below' })
          : t({ context: 'the last number of a range', message: 'To' }),
        t({ context: 'how many', message: 'People' }),
        t`Share (%)`,
      ]
      for (const { from, to, people, share } of bars) yield [from, to, people, share]
    })(),
  )
}

// Who a running week will lose isn't known, so its last cell stays empty. A 0 would say that nobody was lost.
export const newAndLostCsv = (result: NewAndLostResult, timeZone: string) => {
  const names = groupNames()
  return csv([
    [rowHead(result.granularity), ...PEOPLE_GROUPS.map(group => names[group])],
    ...barsOf(result).map(bar => [
      bucketDate(bar.start, result.granularity, timeZone),
      ...PEOPLE_GROUPS.map(group => bar[group]),
    ]),
  ])
}

export const weekdayHourCsv = (result: WeekdayHourResult, { events: [counted] }: InsightQuerySpec) => {
  const ofPeople = counted?.aggregation === AggregationType.UNIQUE_USERS
  const { rows } = weekdayHour(result)
  return csv(
    (function* () {
      yield [t`Weekday`, t`Hour`, ofPeople ? t`Unique users per hour` : t`Total events per hour`, t`Hours counted`]
      for (const { weekday, hour, value, hours } of rows.flatMap(({ squares }) => squares)) {
        yield [weekdayName(weekday, 'long'), hour, value, hours]
      }
    })(),
  )
}

// A row for each part that is split no further, so that their values add up to the whole.
const lowestParts = (part: NestedPart, columns: number, names: readonly string[] = []): Cell[][] => {
  if (part.parts.length > 0) return part.parts.flatMap(each => lowestParts(each, columns, [...names, each.name]))
  const blank = Array.from({ length: columns - names.length }, () => undefined)
  return [[...names, ...blank, part.total]]
}

export const nestedTotalsCsv = (whole: NestedPart, breakdowns: readonly string[]) =>
  csv([[...breakdowns, t`Value`], ...lowestParts(whole, breakdowns.length)])

// A measure's column, with one for the share of the whole where its numbers add up to one.
const measureColumns = (
  { metric, metricProperty }: Pick<TopKQuery, 'metric' | 'metricProperty'>,
  rows: readonly Pick<TopKRow, 'value' | 'isOthers'>[],
  omitOthers?: boolean,
) => {
  const name = aggregations().find(({ value }) => value === metric)?.label
  const head = metricProperty ? `${name} (${metricProperty})` : name
  const { total, showShare } = topKShareInfo(rows, metric, omitOthers)
  return {
    heads: showShare ? [head, t`Share (%)`] : [head],
    cells: (value: number) => (showShare ? [value, (value / total) * 100] : [value]),
  }
}

export const topKCsv = (rows: readonly TopKRow[], query: TopKQuery) => {
  const { dimension, property, omitOthers } = query
  const { heads, cells } = measureColumns(query, rows, omitOthers)
  const isPeople = dimension === TopKQuery_Dimension.USER
  const subjects = () => {
    // Two people can have one name.
    if (isPeople) return [t`User`, t`User ID`]
    return [dimension === TopKQuery_Dimension.PROPERTY ? property : t`Event`]
  }
  const subject = ({ isOthers, profile, dimensionValue }: TopKRow) => {
    if (!isPeople) return [isOthers ? othersLabel() : topKValueLabel(property, dimensionValue)]
    if (isOthers) return [othersLabel(), undefined]
    if (!profile) return [dimensionValue, dimensionValue]
    return [resolveIdentity(profile).name, profile.externalId || profile.id]
  }
  return csv(
    (function* () {
      yield [t`Rank`, ...subjects(), ...heads]
      for (const [i, row] of rows.entries()) {
        yield [row.isOthers ? undefined : i + 1, ...subject(row), ...cells(row.value)]
      }
    })(),
  )
}

export const mapCsv = (countries: readonly CountryActivity[], query: MapQuery) => {
  const { heads, cells } = measureColumns(
    query,
    countries.map(({ count }) => ({ value: count, isOthers: false })),
  )
  return csv(
    (function* () {
      yield [t`Country`, t`Country code`, ...heads]
      for (const { iso, count } of countries) yield [formatCountryName(iso), iso, ...cells(count)]
    })(),
  )
}
