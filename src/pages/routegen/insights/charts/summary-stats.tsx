import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import type { CSSProperties } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { formatPercent } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import type { PeriodChange } from '../period-change'
import type { RealOrChance } from '../real-or-chance'
import { growthFigure, type Trends } from '../trend'
import { formatValue, formatValues, type ValueFormat } from '../value-format'
import { type ChartFigures, Figures } from './figures'
import type { ChartPoint } from './types'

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

/** A figure's change, with what it is worth where that can be said. */
export const wordedChange = (change: string, word: RealOrChance | undefined) => {
  if (!word) return change
  return word === 'real' ? t`${change}, likely real` : t`${change}, could be chance`
}

const changeText = ({ percent, word }: PeriodChange) => {
  const size = Math.min(Math.abs(percent), MOST_PERCENT)
  let sign = percent < 0 ? '−' : '+'
  if (percent === 0) sign = ''
  if (percent > MOST_PERCENT) sign = '>'
  // What can go below 0, as a profit does, can fall by more than all of it.
  if (percent < -MOST_PERCENT) sign = '<−'
  // 9.96 would print as 10.0%.
  return wordedChange(`${sign}${formatPercent(size, size < 9.95 ? 1 : 0)}`, word)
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
  alone = false,
  showSeriesNames = false,
  lightNumbers = false,
  valueFormat,
  granularity,
  totals,
  ofSessions = false,
  comparedTo,
  change,
  trends,
}: {
  series: string[]
  data: ChartPoint[]
  seriesColors: SeriesColor[]
  aggregations: AggregationType[]
  // Headlines that aren't their series' values collapsed: a formula's is the formula of its rows' totals, and the
  // server sends a median's, and that of an average of sessions.
  totals?: (number | undefined)[]
  // Whether the series are of sessions, whose averages say so when the server sent no headline for them.
  ofSessions?: boolean
  compact?: boolean
  // Whether it is the one chart of its page, whose title can say what one line is, and not which of several is which.
  alone?: boolean
  showSeriesNames?: boolean
  lightNumbers?: boolean
  valueFormat?: ValueFormat
  granularity?: Granularity
  // The earlier period of a chart with one line, whose figures end with the change since. The change comes later or
  // not at all, and has its room either way, so the chart below never moves.
  comparedTo?: string
  change?: PeriodChange
  trends?: Trends
}) => {
  const compared = comparedTo && {
    label: comparedTo,
    longest: longestChange(granularity === Granularity.DAY && data.length >= 14),
    value: change && changeText(change),
    hint: change?.word && t`Judged by how much the weeks in each period differ anyway`,
  }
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
  // What stands beside a headline that isn't the number for the whole range.
  const unitOf = (si: number) => {
    // Of people, or of what each of them did: both grow with the bucket.
    if (collapses[si] === 'avg-count' || aggregations[si] === AggregationType.PER_USER_AVG) return perBucket
    return ofSessions && collapses[si] === 'avg' && totals?.[si] === undefined ? t`avg` : undefined
  }
  const growths = series.map((_, si) => growthFigure(trends?.[si], granularity ?? Granularity.DAY))
  const longest = (texts: (string | undefined)[]) => Math.max(0, ...texts.map(text => roomInCh(text ?? '')))
  const growthRoom = longest(growths.map(growth => growth?.value))
  let track = compact ? 9 : 12
  // A name gets what its value leaves of the track, so a longer value, such as «49,7 тыс. $», widens the track.
  if (compact && showSeriesNames) track = (alone ? 12 : 8) + Math.max(0, longest(headlines) - 8) / 2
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
        const unit = unitOf(si)
        const growth = growths[si]

        // Which two figures give the headline context isn't derivable from the collapse rule: an
        // averaged headline wants different neighbours depending on whether it averages counts of
        // people or averages of averages, so it stays a ladder. AVG is checked ahead of the
        // collapse it shares with the user counts.
        let stats: ChartFigures['stats'] = [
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
        } else if (collapse === 'avg' || collapse === 'avg-count' || collapse === 'given') {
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
              {unit ? (
                <span className="-ml-1 shrink-0 whitespace-nowrap text-xs text-muted-foreground">{unit}</span>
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
          <Figures
            key={si}
            compact={compact}
            dot={seriesColors[si]?.dot}
            figures={{ headline: headlines[si] ?? '', unit, stats, growth, change: compared || undefined }}
            name={name}
            named={!compact || (alone && series.length > 1)}
            className={series.length === 1 ? 'col-span-full' : undefined}
          />
        )
      })}
    </div>
  )
}
