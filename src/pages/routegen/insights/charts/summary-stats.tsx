import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { type CSSProperties, Fragment } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { formatPercent } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import type { PeriodChange } from '../period-change'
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

// Above this, a change only says that there was next to nothing before. It is also what bounds the text's length.
const MOST_PERCENT = 999

const changeText = ({ percent, word }: PeriodChange) => {
  const size = Math.min(Math.abs(percent), MOST_PERCENT)
  let sign = percent < 0 ? '−' : '+'
  if (percent === 0) sign = ''
  if (percent > MOST_PERCENT) sign = '>'
  // What can go below 0, as a profit does, can fall by more than all of it.
  if (percent < -MOST_PERCENT) sign = '<−'
  // 9.96 would print as 10.0%.
  const change = `${sign}${formatPercent(size, size < 9.95 ? 1 : 0)}`
  if (!word) return change
  return word === 'real' ? t`${change}, likely real` : t`${change}, could be chance`
}

const longestChange = (withWord: boolean) => {
  const [real, chance] = (['real', 'chance'] as const).map(word =>
    changeText({ percent: Number.NEGATIVE_INFINITY, word: withWord ? word : undefined }),
  )
  return real.length > chance.length ? real : chance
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
  ofSessions = false,
  comparedTo,
  change,
}: {
  series: string[]
  data: ChartPoint[]
  seriesColors: SeriesColor[]
  aggregations: AggregationType[]
  // Headlines that aren't their series' values collapsed: a formula's is the formula of its rows' totals, and the
  // server sends that of an average of sessions.
  totals?: (number | undefined)[]
  // Whether the series are of sessions, whose averages say so when the server sent no headline for them.
  ofSessions?: boolean
  compact?: boolean
  showSeriesNames?: boolean
  lightNumbers?: boolean
  valueFormat?: ValueFormat
  granularity?: Granularity
  // The earlier period of a chart with one line, whose figures end with the change since. The change comes later or
  // not at all, and has its room either way, so the chart below never moves.
  comparedTo?: string
  change?: PeriodChange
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
  // What a headline is, where that isn't the number for the whole range.
  const headlineOf = (si: number) => {
    if (collapses[si] === 'avg-count') return perBucket
    return ofSessions && collapses[si] === 'avg' && totals?.[si] === undefined ? t`avg` : undefined
  }
  // A name gets what its value leaves of the track, so a longer value, such as «49,7 тыс. $», widens the track.
  const namedTrack = `${8 + Math.max(0, ...headlines.map(text => roomInCh(text ?? '') - 8)) / 2}rem`
  return (
    <div
      style={{ '--named-track': namedTrack } as CSSProperties}
      className={cn(
        // Width-driven columns: tiles and the insights panel size independently of the
        // viewport, so fit as many fixed-width tracks as the container allows rather than
        // capping at a viewport breakpoint. min(100%, …) keeps a single track from
        // overflowing a very narrow tile.
        'grid',
        compact && showSeriesNames
          ? 'mb-0 grid-cols-[repeat(auto-fill,minmax(min(100%,var(--named-track)),1fr))] gap-x-4 gap-y-2'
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
        const headline = headlineOf(si)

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
            { label: ofSessions ? t`lowest` : t`min`, value: format(min) },
            { label: ofSessions ? t`highest` : t`max`, value: format(max) },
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
            <div key={si} className="flex min-w-0 items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ background: seriesColors[si]?.dot }} />
              <span className={cn('shrink-0 whitespace-nowrap text-sm tabular-nums text-foreground', inlineWeight)}>
                {headlines[si]}
              </span>
              {headline ? (
                <span className="-ml-1 shrink-0 whitespace-nowrap text-xs text-muted-foreground">{headline}</span>
              ) : null}
              <span translate="no" className="truncate text-xs text-muted-foreground">
                {name}
              </span>
            </div>
          )
        }

        return (
          <div key={si} className={cn('min-w-0 space-y-1', series.length === 1 && 'col-span-full')}>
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
              {headline ? (
                <span className={cn('self-end pb-0.5 text-xs text-muted-foreground', !compact && 'ml-1.5')}>
                  {headline}
                </span>
              ) : null}
            </div>
            {/* As high as the other while it's one line. */}
            <p className={cn('text-xs', comparedTo ? '-my-0.5 leading-4' : 'truncate leading-none')}>
              {stats.map((stat, i) => (
                <Fragment key={stat.label}>
                  {i > 0 && <span className="text-muted-foreground/30"> · </span>}
                  <span className="text-faint">{stat.label}</span>
                  <span className="ml-0.5 text-muted-foreground tabular-nums">{stat.value}</span>
                </Fragment>
              ))}
              {comparedTo && (
                <>
                  <span className={cn('text-muted-foreground/30', !change && 'invisible')}> · </span>
                  {/* The change on top of the longest there is, so the line breaks at the same place without it. */}
                  <span className="inline-grid tabular-nums *:[grid-area:1/1]">
                    <span className="invisible">
                      {comparedTo} {longestChange(granularity === Granularity.DAY && data.length >= 14)}
                    </span>
                    {change && (
                      <span>
                        <span className="text-faint">{comparedTo}</span>{' '}
                        <span
                          title={change.word && t`Judged by how much the weeks in each period differ anyway`}
                          className="text-muted-foreground"
                        >
                          {changeText(change)}
                        </span>
                      </span>
                    )}
                  </span>
                </>
              )}
            </p>
          </div>
        )
      })}
    </div>
  )
}
