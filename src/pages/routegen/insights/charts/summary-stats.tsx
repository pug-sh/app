import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { type CSSProperties, Fragment } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import { growthText, type Trends } from '../trend'
import { formatValue, formatValues, type ValueFormat } from '../value-format'
import type { ChartPoint } from './types'

type DetailStat = { label: string; value: string }

// People counted per bucket can't be added up, so their headline is a typical bucket's and says which.
const PER_BUCKET: Record<Granularity, MessageDescriptor> = {
  [Granularity.UNSPECIFIED]: msg`per day`,
  [Granularity.MINUTE]: msg`per minute`,
  [Granularity.HOUR]: msg`per hour`,
  [Granularity.DAY]: msg`per day`,
  [Granularity.WEEK]: msg`per week`,
  [Granularity.MONTH]: msg`per month`,
}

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
  trends,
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
  trends?: Trends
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
  const perBucket = i18n._(PER_BUCKET[granularity ?? Granularity.DAY])
  const growths = series.map((_, si): { label?: string; value: string } | undefined => {
    const trend = trends?.[si]
    if (trend && !trend.clear) return { value: t`no clear trend` }
    if (trend?.growth === undefined) return undefined
    return { label: t`trend`, value: growthText(trend.growth, granularity ?? Granularity.DAY) }
  })
  const longest = (texts: (string | undefined)[]) => Math.max(0, ...texts.map(text => roomInCh(text ?? '')))
  const growthRoom = longest(growths.map(growth => growth?.value))
  let track = compact ? 9 : 12
  // A name gets what its value leaves of the track, so a longer value, such as «49,7 тыс. $», widens the track.
  if (compact && showSeriesNames) track = 8 + Math.max(0, longest(headlines) - 8) / 2
  // As wide as a name with its growth.
  const growthTrack = showSeriesNames ? track + 0.35 * growthRoom : track
  return (
    <div
      style={{ '--track': `${track}rem`, '--growth-track': `${growthTrack}rem` } as CSSProperties}
      className={cn(
        // Width-driven columns: tiles and the insights panel size independently of the
        // viewport, so fit as many fixed-width tracks as the container allows rather than
        // capping at a viewport breakpoint. min(100%, …) keeps a single track from
        // overflowing a very narrow tile.
        'grid',
        // Columns stay wide enough for the growths while two of them fit. In a narrower tile they go back to what they
        // were, and the growths go, since one column of names would take the chart's height.
        growthRoom > 0
          ? 'grid-cols-[repeat(auto-fit,minmax(clamp(min(100%,var(--track)),(100%_-_2*var(--growth-track)_-_1rem)*999,var(--growth-track)),1fr))]'
          : 'grid-cols-[repeat(auto-fill,minmax(min(100%,var(--track)),1fr))]',
        compact ? 'mb-0' : 'mb-1 gap-4',
        compact && (showSeriesNames ? 'gap-x-4 gap-y-2' : 'gap-x-5 gap-y-4'),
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
        const growth = growths[si]

        // Which two figures give the headline context isn't derivable from the collapse rule: an
        // averaged headline wants different neighbours depending on whether it averages counts of
        // people or averages of averages, so it stays a ladder. AVG is checked ahead of the
        // collapse it shares with the user counts.
        let stats: DetailStat[] = [
          { label: t`avg`, value: average },
          { label: t`peak`, value: format(max) },
        ]
        if (aggregation === AggregationType.AVG) {
          stats = [
            { label: t`min`, value: format(min) },
            { label: t`max`, value: format(max) },
          ]
        } else if (aggregation === AggregationType.MAX) {
          stats = [
            { label: t`avg`, value: average },
            { label: t`floor`, value: format(min) },
          ]
        } else if (collapse === 'avg' || collapse === 'avg-count') {
          stats = [
            { label: t`peak`, value: format(max) },
            { label: t`floor`, value: format(min) },
          ]
        }

        if (showSeriesNames) {
          return (
            <div key={si} className="@container flex min-w-0 items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
              <span className={cn('shrink-0 whitespace-nowrap text-sm tabular-nums text-foreground', inlineWeight)}>
                {headlines[si]}
              </span>
              {collapse === 'avg-count' ? (
                <span className="-ml-1 shrink-0 whitespace-nowrap text-xs text-muted-foreground">{perBucket}</span>
              ) : null}
              <span translate="no" className="truncate text-xs text-muted-foreground">
                {name}
              </span>
              {growth ? (
                <span className="max-w-[calc((100cqw_-_var(--growth-track)_+_1px)*999)] shrink-0 overflow-hidden whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                  {growth.value}
                </span>
              ) : null}
            </div>
          )
        }

        return (
          <div key={si} className="min-w-0 space-y-1">
            {!compact && (
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
                <span translate="no" className="truncate text-[12px] font-medium text-muted-foreground">
                  {name}
                </span>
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
            {/* One line high. Where the others leave a growth no room, it wraps out of sight, whole. */}
            <p className="flex h-3 flex-wrap overflow-hidden text-xs leading-none">
              <span className="max-w-full truncate">
                {stats.map((stat, i) => (
                  <Fragment key={stat.label}>
                    {i > 0 && <span className="text-muted-foreground/30"> · </span>}
                    <span className="text-faint">{stat.label}</span>
                    <span className="ml-0.5 text-muted-foreground tabular-nums">{stat.value}</span>
                  </Fragment>
                ))}
              </span>
              {growth ? (
                <span className="whitespace-pre">
                  <span className="text-muted-foreground/30"> · </span>
                  {growth.label ? <span className="mr-0.5 text-faint">{growth.label}</span> : null}
                  <span className="text-muted-foreground tabular-nums">{growth.value}</span>
                </span>
              ) : null}
            </p>
          </div>
        )
      })}
    </div>
  )
}
