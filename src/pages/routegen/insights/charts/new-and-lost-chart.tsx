import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { memo, useCallback, useMemo } from 'react'
import type { Granularity, NewAndLostResult } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ComposedChart } from '@/components/charts/composed-chart'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { composite } from '@/lib/color/contrast'
import { fromHex, type Oklch, toHex } from '@/lib/color/oklch'
import { seriesColorIn } from '@/lib/event-colors'
import { nextZoneBucket } from '@/lib/timezone'
import { cn } from '@/lib/utils'
import { ANCHORS } from '@/theme/data-palette'
import {
  barsOf,
  barTitle,
  looksNewSince,
  type NewAndLostBar,
  newAndLostFigures,
  PEOPLE_GROUPS,
  type PeopleGroup,
  type PeopleRow,
  rowsOf,
} from '../new-and-lost'
import { rowHead } from '../retention-totals'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { MAX_BAR_WIDTH } from './bar-chart'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { useChartMargin, useVendoredChartPrep } from './common'
import { ChartTooltip, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { fmtDay } from './helpers'
import { SeriesBar } from './series-bar'
import { openBucketText } from './still-counting-text'
import { Grid, YAxis } from './y-axis'

type Shades = Record<PeopleGroup, string>

// Who came is in the colour of the event, who only stayed in grey, and who was lost in the theme's colour for a loss.
const useShades = (name: string): Shades => {
  const { data, tokens, style } = useAtomValue(compiledThemeAtom)
  return useMemo(() => {
    const ground = style.tiles === 'card' ? tokens.card : tokens.background
    const shade = (color: Oklch, strength: number) => toHex(composite(color, ground, strength))
    const event = fromHex(seriesColorIn(data, name).dot)
    return {
      newcomers: shade(event, 0.95),
      returned: shade(event, 0.6),
      stayed: shade(tokens['muted-foreground'], 0.32),
      lost: shade(fromHex(data.events[ANCHORS.failure].dot), 0.8),
    }
  }, [name, data, tokens, style])
}

const Bars = ({
  bars,
  name,
  shades,
  granularity,
  timeZone,
  countedAt,
  className,
}: {
  bars: readonly NewAndLostBar[]
  name: string
  shades: Shades
  granularity: Granularity
  timeZone: string
  countedAt?: Date
  className?: string
}) => {
  const names = useMemo(() => [name], [name])
  const colors = useMemo(() => PEOPLE_GROUPS.map(group => ({ line: shades[group], fill: '', dot: '' })), [shades])
  const points = useMemo(
    () =>
      bars.map(({ start, newcomers, returned, stayed, lost = Number.NaN }) => ({
        date: start,
        values: [newcomers, returned, stayed, -lost],
      })),
    [bars],
  )
  const { chartData, formatTick, dateLabelFormatters } = useVendoredChartPrep(
    points,
    PEOPLE_GROUPS,
    colors,
    granularity,
    timeZone,
  )
  // Below the line they are people too.
  const formatPeople = useCallback((value: number) => formatTick(Math.abs(value)), [formatTick])
  const labels = useMemo(
    () => ({ ...dateLabelFormatters, title: (start: Date) => barTitle(start, granularity, timeZone) }),
    [dateLabelFormatters, granularity, timeZone],
  )
  const notes = useChartNotes(chartData, labels, true)
  const margin = useChartMargin(chartData, PEOPLE_GROUPS.length, formatPeople, {
    bars: true,
    stacked: true,
    ...notes.room,
  })

  const running = bars.findIndex(({ lost }) => lost === undefined)
  const tooltipRows = useCallback(
    (point: Record<string, unknown>) => {
      const index = bars.findIndex(({ start }) => start === point.date)
      if (index < 0) return []
      const rows = rowsOf(bars[index], granularity).map(({ group, label, value }) => ({
        color: group ? shades[group] : '',
        label,
        value,
      }))
      if (index !== running || !countedAt) return rows
      const dates = bars.map(({ start }) => start)
      const endOf = (at: number) => nextZoneBucket(dates[at], granularity, timeZone) ?? dates[at]
      const label = openBucketText({ dates, from: running, to: countedAt, endOf }, index, timeZone)
      return [...rows, { color: '', label, value: '' }]
    },
    [bars, granularity, shades, running, countedAt, timeZone],
  )

  return (
    <DateLabelProvider value={labels}>
      <ChartNotesProvider value={notes}>
        <ComposedChart
          aspectRatio="auto"
          className={className}
          data={chartData}
          margin={margin}
          maxBarSize={MAX_BAR_WIDTH}
          stacked
          stackGap={1}
        >
          <Grid whole strongZero />
          <XAxis />
          <YAxis whole formatValue={formatPeople} />
          {/* Behind what comes after it. */}
          <AnnotationBands />
          {PEOPLE_GROUPS.map((group, i) => (
            <SeriesBar
              key={group}
              dataKey={`series${i}`}
              fill={shades[group]}
              openFrom={running < 0 ? bars.length : running}
              radius={2}
            />
          ))}
          <AnnotationLayer />
          <DragRangeBar names={names} colors={colors} />
          <ChartTooltip rows={tooltipRows} showCrosshair={false} showDots={false} />
        </ComposedChart>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
}

const hasGroup = (row: PeopleRow): row is PeopleRow & { group: PeopleGroup } => row.group !== undefined

/** Who was new, came back, stayed and was lost in each day, week or month. */
export const NewAndLostChart = memo(function NewAndLostChart({
  result,
  name,
  ofAnyEvent = false,
  timeZone,
  countedAt,
  compact = false,
}: {
  result: NewAndLostResult
  // Of the event, for its colour.
  name: string
  // Whether it is about everything people do, and not about one event.
  ofAnyEvent?: boolean
  timeZone: string
  countedAt?: Date
  compact?: boolean
}) {
  const { granularity } = result
  const shades = useShades(name)
  const bars = useMemo(() => barsOf(result), [result])
  const { headline, unit, ratio, groups } = newAndLostFigures(bars, granularity)
  const since = looksNewSince(result, bars)
  const day = since && fmtDay(since, timeZone)

  return (
    <div className={cn('flex flex-col', compact ? 'h-full min-h-0 gap-2' : 'gap-3')}>
      <div className={cn('flex flex-wrap items-end justify-between', compact ? 'gap-x-4 gap-y-1' : 'gap-x-8 gap-y-2')}>
        <div className="flex items-end gap-1.5">
          <p
            className={cn(
              'font-medium whitespace-nowrap tracking-tight text-foreground tabular-nums',
              compact ? 'text-lg' : 'text-[22px]',
            )}
          >
            {headline}
          </p>
          {/* An element each, or a page that a browser translates keeps the words of an earlier answer. */}
          <p className="pb-0.5 text-xs text-muted-foreground tabular-nums">
            <span>{unit}</span>
            {ratio && !compact ? (
              <>
                <span className="text-muted-foreground/30"> · </span>
                <span>{ratio}</span>
              </>
            ) : null}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 pb-0.5">
          {groups.filter(hasGroup).map(({ group, label, value }) => (
            <li key={group} className="flex items-center gap-1.5 text-xs whitespace-nowrap">
              <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: shades[group] }} />
              <span className="font-medium text-foreground tabular-nums">{value}</span>{' '}
              <span className="text-muted-foreground">{label}</span>
            </li>
          ))}
        </ul>
      </div>
      <Bars
        bars={bars}
        name={name}
        shades={shades}
        granularity={granularity}
        timeZone={timeZone}
        countedAt={countedAt}
        className={cn('w-full', compact ? 'min-h-0 flex-1' : 'h-80')}
      />
      {day ? (
        <p className="text-xs text-muted-foreground">
          {ofAnyEvent
            ? t`Pug has events since ${day}. Whoever came before that looks new in the first weeks.`
            : t`Pug has this event since ${day}. Whoever did it before that looks new in the first weeks.`}
        </p>
      ) : null}
      <table className="sr-only">
        <thead>
          <tr>
            <th scope="col">{rowHead(granularity)}</th>
            {groups.map(({ group, label }) => (
              <th key={group} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bars.map(bar => (
            <tr key={bar.start.getTime()}>
              <th scope="row">{barTitle(bar.start, granularity, timeZone)}</th>
              {rowsOf(bar, granularity)
                .filter(hasGroup)
                .map(({ group, value }) => (
                  <td key={group}>{value}</td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
})
