import { Fragment } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import { formatValue } from '../value-format'
import type { ChartPoint } from './types'

type DetailStat = { label: string; value: string }

export const SummaryStats = ({
  series,
  data,
  seriesColors,
  aggregations,
  compact = false,
  showSeriesNames = false,
  lightNumbers = false,
  valueFormat = VisualizationOptions_YAxisFormat.UNSPECIFIED,
}: {
  series: string[]
  data: ChartPoint[]
  seriesColors: SeriesColor[]
  aggregations: AggregationType[]
  compact?: boolean
  showSeriesNames?: boolean
  lightNumbers?: boolean
  valueFormat?: VisualizationOptions_YAxisFormat
}) => {
  const inlineWeight = lightNumbers ? 'font-normal' : 'font-medium'
  const format = (value: number) => formatValue(value, valueFormat, 'short')
  // An average of counts would read 12.333 in Plain. The other formats set their own precision, and rounding would
  // zero a percent, which is stored as a fraction.
  const roundAverage = valueFormat === VisualizationOptions_YAxisFormat.UNSPECIFIED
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
        const vals = data.map(d => d.values[si] ?? 0)
        const total = vals.reduce((a, b) => a + b, 0)
        const avg = vals.length > 0 ? total / vals.length : 0
        const average = format(roundAverage ? Math.round(avg) : avg)
        const min = vals.length > 0 ? Math.min(...vals) : 0
        const max = Math.max(...vals, 0)
        const aggregation = aggregations[si] ?? AggregationType.TOTAL

        const collapse = SERIES_COLLAPSE[aggregation]
        const headline = collapseValues(vals, collapse)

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
        } else if (collapse === 'avg') {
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
                {format(headline)}
              </span>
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
                {format(headline)}
              </p>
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
