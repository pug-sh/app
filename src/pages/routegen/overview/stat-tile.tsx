import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { type CSSProperties, type ReactNode, useMemo } from 'react'
import {
  type DataPoint,
  type Granularity,
  type QueryRequest,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { useSparklineHover } from '@/components/charts/sparkline'
import type { TimeRange } from '@/components/date-range-picker'
import PendingFigure from '@/components/pending-figure'
import { Button } from '@/components/ui/button'
import { themeStyleAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { statTileFill, TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { statTileAt, TODAYS_LINE } from '@/theme/style'
import { type CompareTo, compareAgo } from '../dashboards/compare-query'
import { DeltaBadge, figureEms, formatDelta, Sparkline } from '../dashboards/kpi-tile'
import { formatTooltipDate } from '../insights/charts/helpers'
import { buildChartData, emptyReadsAsZero } from '../insights/helpers'
import { useComparison } from './use-comparison'
import { useTrafficQuery } from './use-traffic-query'

// Trends drop empty buckets: a count's are real zeros, gridded like the charts over `fillRange`, but an average's
// have no value.
export const sparkPoints = (
  points: readonly DataPoint[],
  granularity: Granularity,
  timeZone: string,
  fillRange: TimeRange | undefined,
) => {
  if (fillRange) {
    return buildChartData([create(TrendSeriesSchema, { points: [...points] })], granularity, timeZone, fillRange)
  }
  return points.flatMap(point => (point.time ? [{ date: timestampDate(point.time), values: [point.value] }] : []))
}

export const StatTile = ({
  index,
  label,
  description,
  scalarQuery,
  trendQuery,
  formatValue,
  lowerIsBetter,
  selected,
  onSelect,
  range,
  granularity,
  queryKeyPrefix,
  compareTo,
}: {
  // Its place in its row, which its color goes by in a theme that gives each tile one.
  index: number
  label: ReactNode
  description?: string
  // SEGMENTATION for the headline and TRENDS for the sparkline, over the same measure and filters.
  scalarQuery: QueryRequest
  trendQuery: QueryRequest
  formatValue: (value: number) => string
  lowerIsBetter?: boolean
  selected: boolean
  onSelect: () => void
  range: TimeRange
  granularity: Granularity
  queryKeyPrefix: string
  compareTo: CompareTo
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const { result, fresh, error, retry, queryKey } = useTrafficQuery(scalarQuery, range, granularity, queryKeyPrefix)
  const { comparison, renew } = useComparison(range, granularity, compareTo, queryKey)
  // Off still hands the hook a window, which it never sends.
  const {
    result: priorResult,
    fresh: priorFresh,
    error: priorError,
    retry: retryPrior,
  } = useTrafficQuery(scalarQuery, comparison ?? range, granularity, `${queryKeyPrefix}-prev`, {
    align: false,
    enabled: compareTo !== 'off',
  })
  const {
    answered: trend,
    error: trendError,
    retry: retryTrend,
  } = useTrafficQuery(trendQuery, range, granularity, `${queryKeyPrefix}-spark`)

  const spark = useMemo(() => {
    if (trend?.result.case !== 'trends') return []
    return sparkPoints(trend.result.value.series[0]?.points ?? [], trend.granularity, timeZone, trend.fillRange)
  }, [trend, timeZone])

  return (
    <StatTileView
      index={index}
      label={label}
      description={description}
      formatValue={formatValue}
      lowerIsBetter={lowerIsBetter}
      selected={selected}
      onSelect={onSelect}
      value={result.case === 'segmentation' ? result.value.total : undefined}
      priorValue={priorResult.case === 'segmentation' ? priorResult.value.total : undefined}
      // A count of 0 means the window held nothing. An average of 0 may be a real 0%, so it isn't taken for one.
      priorEmpty={
        priorResult.case === 'segmentation' && priorResult.value.total === 0 && emptyReadsAsZero(scalarQuery.spec)
      }
      compareTo={compareTo}
      pending={result.case === undefined}
      // Both windows reload on a new range or comparison, and either can land first, so a delta waits until both
      // answers are the current requests' own. Off is read off the setting, since the hook drops the earlier
      // window's answer a render later.
      settled={compareTo !== 'off' && fresh && priorFresh}
      spark={spark}
      sparkGranularity={trend?.granularity ?? granularity}
      // Retry re-runs all three queries, which fail together.
      failed={error ?? priorError ?? trendError}
      onRetry={() => {
        renew()
        retry()
        retryPrior()
        retryTrend()
      }}
    />
  )
}

// One line, as large as the tile allows. English's widest figure, "23h 59m", is 4.16em in Inter, so a size of 24% of the
// tile's inner width just fits it. The other fonts a theme can name reach 4.26em, which its padding takes. The tile has
// to be the @container, or cqi is a share of the window.
export const STAT_FIGURE =
  'mt-1 font-title text-[min(2.25rem,var(--fit,24cqi))] leading-10 tracking-tight whitespace-nowrap tabular-nums'

// oxlint-disable-next-line lingui/no-unlocalized-strings -- measured, never shown
const FITS_AT_24 = figureEms('23h 59m')

/** The share of the tile's inner width a figure's size takes: less than 24 for a wider one, such as `127,4 тыс.`. */
export const statFigureShare = (figure: string) => 24 * Math.min(1, FITS_AT_24 / figureEms(figure))

// A stat tile as drawn, from figures fetched elsewhere: StatTile's three queries, or the one SESSION_STATS
// answer the session tiles share.
export const StatTileView = ({
  index,
  label,
  description,
  formatValue,
  lowerIsBetter,
  selected,
  onSelect,
  value,
  priorValue,
  priorEmpty,
  compareTo,
  pending,
  settled,
  spark,
  sparkGranularity,
  failed,
  onRetry,
}: {
  index: number
  label: ReactNode
  description?: string
  formatValue: (value: number) => string
  lowerIsBetter?: boolean
  selected: boolean
  onSelect: () => void
  value: number | undefined
  priorValue: number | undefined
  // The earlier window held no data at all, rather than a figure of 0.
  priorEmpty: boolean
  compareTo: CompareTo
  // No answer yet. `loading` from the hook flips in an effect, so it would draw the dash for a frame first.
  pending: boolean
  // Both figures answer the question now on screen, so the delta between them means something.
  settled: boolean
  spark: ReturnType<typeof sparkPoints>
  sparkGranularity: Granularity
  failed: string | null
  onRetry: () => void
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const hover = useSparklineHover()
  const sparkValues = useMemo(() => spark.map(point => ({ value: point.values[0] })), [spark])
  const style = useAtomValue(themeStyleAtom)
  const colors = statTileAt(style, index)

  // A bare en dash would read as an empty window. A <div>, since Retry can't nest in the tile's <button>.
  if (failed) {
    return (
      <div
        className={cn('flex h-[9.25rem] min-h-0 flex-col rounded-lg px-4 py-3 text-left', TILE_SURFACE)}
        // Never the solid one: its ink would be lost on Retry's own hover.
        style={statTileFill(colors, false)}
      >
        <span className="truncate text-sm font-medium text-muted-foreground">{label}</span>
        <div className="flex min-h-0 flex-1 flex-col items-start justify-center gap-2">
          <span className="text-xs text-muted-foreground" title={failed}>
            <Trans>Failed to load</Trans>
          </span>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      </div>
    )
  }

  const delta = settled && value !== undefined && priorValue !== undefined ? formatDelta(value, priorValue) : null
  const hovered = hover.index !== null ? spark[hover.index] : undefined
  const shown = hovered?.values[0] ?? value
  let figure: ReactNode = '–'
  let fit: CSSProperties | undefined
  if (shown !== undefined) {
    const text = formatValue(shown)
    figure = text
    // A hovered bucket's figure keeps the size of the whole window's, unless it needs a smaller one.
    const share = Math.min(statFigureShare(text), statFigureShare(formatValue(value ?? shown)))
    if (share < 24) fit = { '--fit': `${share.toFixed(1)}cqi` } as CSSProperties
  } else if (pending) figure = <PendingFigure />

  let caption: ReactNode = null
  if (hovered) {
    caption = (
      <span className="text-xs tabular-nums text-muted-foreground">
        {formatTooltipDate(hovered.date, sparkGranularity, timeZone)}
      </span>
    )
  } else if (delta) {
    caption = <DeltaBadge pct={delta.pct} label={delta.label} lowerIsBetter={lowerIsBetter} onColor={!!colors?.fill} />
  } else if (settled && priorEmpty && compareTo !== 'prior' && compareTo !== 'off') {
    // Only for a window someone picked. On the default, a project's first day would say it on every tile, and the
    // chart below says it once. One line tall, so a tile too narrow for the window's name drops it whole.
    const ago = <span className="whitespace-nowrap">{compareAgo(compareTo)}</span>
    caption = (
      <span className="h-4 overflow-hidden text-xs text-muted-foreground">
        <Trans>no data {ago}</Trans>
      </span>
    )
  }

  // The picked tile is outlined in its own color, or filled with it.
  const outline = selected && colors ? { borderColor: `${colors.color.line}80` } : undefined
  const sparkColor = selected && colors?.fill ? colors.fill.picked.ink : colors?.color.line
  const sparkFill = colors?.fill ? 0.6 : 0.5

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      title={description}
      className={cn(
        '@container flex h-[9.25rem] min-h-0 flex-col overflow-hidden rounded-lg px-4 py-3 text-left text-foreground transition-colors',
        TILE_SURFACE,
        selected
          ? 'border-chart-1/50 dark:border-chart-1/50 card-tiles:border-chart-1/50'
          : 'dark:hover:border-foreground/25',
      )}
      style={statTileFill(colors, selected) ?? outline}
    >
      <span className="truncate text-sm font-medium text-muted-foreground">{label}</span>
      <span className={STAT_FIGURE} style={fit}>
        {figure}
      </span>
      <div className="mt-1 flex h-5 items-center">{caption}</div>

      {/* Fixed shallow band pinned to the bottom edge: given the full leftover height the vertical stretch
          exaggerated every wiggle and the trend out-shouted the number. */}
      <div
        aria-hidden
        className={cn('-mx-4 -mb-3 mt-auto h-10', !colors && (selected ? 'text-chart-1' : 'text-muted-foreground/35'))}
        style={colors && { color: sparkColor }}
      >
        {sparkValues.length >= 2 ? (
          <Sparkline
            points={sparkValues}
            baseline="zero"
            // Three quarters of the chart below's.
            strokeWidth={0.75 * TODAYS_LINE}
            fillOpacity={colors && sparkFill}
            {...hover.sparklineProps}
          />
        ) : null}
      </div>
    </button>
  )
}
