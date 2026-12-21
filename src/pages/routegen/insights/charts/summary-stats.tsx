import { Fragment } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import { formatValue, formatValues, type ValueFormat } from '../value-format'
import type { ChartPoint } from './types'

type DetailStat = { label: string; value: string }

// People counted per bucket can't be added up, so their headline is a typical bucket's and says which.
const PER_BUCKET = {
  [Granularity.UNSPECIFIED]: 'per day',
  [Granularity.MINUTE]: 'per minute',
  [Granularity.HOUR]: 'per hour',
  [Granularity.DAY]: 'per day',
  [Granularity.WEEK]: 'per week',
  [Granularity.MONTH]: 'per month',
} as const satisfies Record<Granularity, string>

export const SummaryStats = ({
  series,
  data,
  seriesColors,
  aggregations,
  compact = false,
  showSeriesNames = false,
  lightNumbers = false,
  valueFormat,
  granularity,
  totals,
}: {
  series: string[]
  data: ChartPoint[]
  seriesColors: SeriesColor[]
  aggregations: AggregationType[]
  // Headlines that aren't their series' values collapsed: a formula's is the formula of its rows' totals.
  totals?: (number | undefined)[]
  compact?: boolean
  showSeriesNames?: boolean
  lightNumbers?: boolean
  valueFormat?: ValueFormat
  granularity?: Granularity
}) => {
  const inlineWeight = lightNumbers ? 'font-normal' : 'font-medium'
  const format = (value: number) => formatValue(value, valueFormat, 'short')
  // An average of counts would read 12.33 in Plain. The other formats set their own precision, and rounding would
  // zero a percent stored as a fraction, as it would a formula's rate.
  const plain =
    (valueFormat?.kind ?? VisualizationOptions_YAxisFormat.UNSPECIFIED) === VisualizationOptions_YAxisFormat.UNSPECIFIED
  const roundAverage = (si: number) => plain && totals?.[si] === undefined
  const columns = series.map((_, si) => data.map(d => d.values[si] ?? 0).filter(value => !Number.isNaN(value)))
  const collapses = series.map((_, si) => SERIES_COLLAPSE[aggregations[si] ?? AggregationType.TOTAL])
  // People print whole, so only the other headlines share a precision.
  const aligned = formatValues(
    columns.flatMap((vals, si) =>
      collapses[si] === 'avg-count' ? [] : [totals?.[si] ?? collapseValues(vals, collapses[si])],
    ),
    valueFormat,
    'short',
  )
  const headlines = columns.map((vals, si) =>
    collapses[si] === 'avg-count' ? format(Math.round(collapseValues(vals, 'avg-count'))) : aligned.shift(),
  )
  const perBucket = PER_BUCKET[granularity ?? Granularity.DAY]
  return (
    <div
      className={cn(
        // Width-driven columns: tiles and the insights panel size independently of the
        // viewport, so fit as many fixed-width tracks as the container allows rather than
        // capping at a viewport breakpoint. min(100%, …) keeps a single track from
        // overflowing a very narrow tile.
        'grid',
        compact && showSeriesNames
          ? 'mb-0 grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-x-4 gap-y-2'
          : compact
            ? 'mb-0 grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-x-5 gap-y-4'
            : 'mb-1 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-4',
      )}
    >
      {series.map((name, si) => {
        const vals = columns[si]
        const total = vals.reduce((a, b) => a + b, 0)
        const avg = vals.length > 0 ? total / vals.length : Number.NaN
        const average = format(roundAverage(si) ? Math.round(avg) : avg)
        const min = vals.length > 0 ? Math.min(...vals) : Number.NaN
        const max = vals.length > 0 ? Math.max(...vals) : Number.NaN
        const aggregation = aggregations[si] ?? AggregationType.TOTAL

        const collapse = collapses[si]

        // Which two figures give the headline context isn't derivable from the collapse rule: an
        // averaged headline wants different neighbours depending on whether it averages counts of
        // people or averages of averages, so it stays a ladder. AVG is checked ahead of the
        // collapse it shares with the user counts.
        let stats: DetailStat[] = [
          { label: 'avg', value: average },
          { label: 'peak', value: format(max) },
        ]
        if (aggregation === AggregationType.AVG) {
          stats = [
            { label: 'min', value: format(min) },
            { label: 'max', value: format(max) },
          ]
        } else if (aggregation === AggregationType.MAX) {
          stats = [
            { label: 'avg', value: average },
            { label: 'floor', value: format(min) },
          ]
        } else if (collapse === 'avg' || collapse === 'avg-count') {
          stats = [
            { label: 'peak', value: format(max) },
            { label: 'floor', value: format(min) },
          ]
        }

        if (showSeriesNames) {
          return (
            <div key={si} className="flex min-w-0 items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
              <span className={cn('shrink-0 whitespace-nowrap text-sm tabular-nums text-foreground', inlineWeight)}>
                {headlines[si]}
              </span>
              {collapse === 'avg-count' ? (
                <span className="-ml-1 shrink-0 whitespace-nowrap text-xs text-muted-foreground">{perBucket}</span>
              ) : null}
              <span className="truncate text-xs text-muted-foreground">{name}</span>
            </div>
          )
        }

        return (
          <div key={si} className="min-w-0 space-y-1">
            {!compact && (
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
                <span className="truncate text-[12px] font-medium text-muted-foreground">{name}</span>
              </div>
            )}
            <div className={cn('flex items-center', compact ? 'gap-2' : 'gap-0')}>
              {compact && (
                <span className="size-2 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
              )}
              <p
                className={cn(
                  'whitespace-nowrap tracking-tight tabular-nums text-foreground',
                  'font-medium',
                  compact ? 'text-lg' : 'text-[22px]',
                )}
              >
                {headlines[si]}
              </p>
              {collapse === 'avg-count' ? (
                <span className={cn('self-end pb-0.5 text-xs text-muted-foreground', !compact && 'ml-1.5')}>
                  {perBucket}
                </span>
              ) : null}
            </div>
            <p className="truncate text-xs leading-none">
              {stats.map((stat, i) => (
                <Fragment key={stat.label}>
                  {i > 0 && <span className="text-muted-foreground/30"> · </span>}
                  <span className="text-faint">{stat.label}</span>
                  <span className="ml-0.5 text-muted-foreground tabular-nums">{stat.value}</span>
                </Fragment>
              ))}
            </p>
          </div>
        )
      })}
    </div>
  )
}
