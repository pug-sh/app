import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useMemo } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, TrendSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ParentSize } from '@/components/charts/chart-parent-size'
import { AreaSparkline, useSparklineHover } from '@/components/charts/sparkline'
import type { TimeRange } from '@/components/date-range-picker'
import PendingFigure from '@/components/pending-figure'
import { themeStyleAtom } from '@/data/theme.atoms'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { TODAYS_LINE } from '@/theme/style'
import { yAxisLabelWidth } from '../insights/charts/helpers'
import { CompareUnavailable } from '../insights/content'
import { rowsRead } from '../insights/formula'
import type { FormulaFigure, TrendsDraw } from '../insights/formula-series'
import { needsTotal, type SeriesAggregationResolver, seriesTotal } from '../insights/helpers'
import type { FunnelAnswer } from '../insights/use-over-time'
import { toneTextClass } from './accent-palette'
import { evaluateThresholds } from './thresholds'

export type KpiCompare =
  | {
      series: TrendSeries[]
      label: string
      granularity: Granularity
      fillRange: TimeRange | undefined
      coveredRange?: TimeRange
    }
  // A funnel over time's, which is never a KPI.
  | { funnel: FunnelAnswer; label: string }
  // The window answered and held nothing, and the label says so.
  | { empty: true; label: string }
  | { error: true; label: string; retry?: () => void }
  | { pending: true; label: string }

type KpiTileProps = {
  tile: DashboardTile
  currentSeries: TrendSeries[]
  // Resolves a series to the aggregation that produced it. Applies to `compare`'s series too, which
  // is why it's a function: that's a different query's result and shares nothing but the spec.
  aggregationFor: SeriesAggregationResolver
  // Takes the place of the series' figure and sparkline, in both windows.
  formula?: { current: FormulaFigure; prior: number | undefined }
  compare?: KpiCompare
  formatValue: (value: number) => string
  formatDate: (date: Date) => string
  metadata?: string
  // Whether a fall is good news, which it is green for.
  lowerIsBetter?: boolean
  lightMetric?: boolean
  // Only for a settled count: a pending query, or an average of nothing, has no value, not zero.
  zeroWhenEmpty?: boolean
  // Says that one of its events hasn't come in.
  noneYet?: ReactNode
  pending?: boolean
}

// KPI tiles aren't designed for multi-series queries, but if the underlying spec
// yields multiple series we collapse to a single number rather than render
// nothing. Returns NaN when there are no series at all so the renderer can
// distinguish "no data" from a true zero.
//
// Each series is asked what produced it rather than being read off a position, so the comparison
// window (a separate query, with its own series) summarizes correctly instead of borrowing the
// current window's order. Only counts sum; SERIES_COLLAPSE decides. Several series whose totals only
// the server knows have none together.
const summarize = (series: TrendSeries[], aggregationFor: SeriesAggregationResolver) => {
  if (series.length === 0) return Number.NaN
  if (series.length > 1 && series.some(entry => needsTotal(aggregationFor(entry)))) return Number.NaN
  return series.reduce((acc, entry) => acc + seriesTotal(entry, aggregationFor(entry)), 0)
}

// Why a query has no one number: several series whose totals only the server knows have none together.
export const kpiBlockedReason = ({ kinds, rows, formulas: [formula] }: TrendsDraw, isSplit: boolean) => {
  const read = formula ? rowsRead(formula.node) : kinds.map((_, row) => row)
  const serverTotals = read.filter(row => needsTotal(rows[row]?.aggregation))
  if (serverTotals.length === 0) return undefined
  // A row of any event has a series for each kind, unless it asks for one.
  const isByKind = serverTotals.some(row => kinds[row] === '' && !rows[row]?.combineKinds)
  if (formula && !isByKind) return isSplit ? t`Needs no breakdown` : undefined
  const isOneSeries = kinds.length === 1 && !isByKind && !isSplit
  return isOneSeries ? undefined : t`Needs one event and no breakdown`
}

export const KpiReason = ({ reason }: { reason: string }) => (
  <div className="flex h-full flex-col items-start justify-center">
    <p className="line-clamp-4 text-sm text-muted-foreground" title={reason}>
      {reason}
    </p>
  </div>
)

// A figure's width in em, at most. The glyph table is in 12px, and tabular-nums sets every digit as wide as the widest.
export const figureEms = (text: string) => yAxisLabelWidth(text.replace(/\d/g, '0')) / 12

// Exported so the traffic stat tiles show the identical increasing/decreasing badge: one
// source of truth for the delta visual across both overview modes.
export const formatDelta = (current: number, prior: number): { pct: number; label: string } | null => {
  if (!Number.isFinite(prior) || prior === 0) return null
  if (!Number.isFinite(current)) return null
  const pct = ((current - prior) / Math.abs(prior)) * 100
  return { pct, label: formatPercent(Math.abs(pct), 1) }
}

export const DeltaBadge = ({
  pct,
  label,
  lowerIsBetter = false,
  onColor = false,
}: {
  pct: number
  label: string
  lowerIsBetter?: boolean
  // On a tile a theme fills with a color, which green and red don't read on, so it brings a card's ground of its own.
  onColor?: boolean
}) => {
  const rising = pct >= 0
  const Icon = rising ? TrendingUp : TrendingDown
  // The arrow follows the number, the color follows whether that direction is good. They diverge for
  // lower-is-better metrics like bounce rate, where a climbing value is a regression, not a win.
  const good = lowerIsBetter ? pct <= 0 : pct >= 0
  return (
    <span
      translate="no"
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-xs tabular-nums',
        'font-medium',
        good ? 'text-positive' : 'text-negative',
        onColor && 'bg-card',
        !onColor && (good ? 'bg-success/15 dark:bg-success/10' : 'bg-destructive/15 dark:bg-destructive/10'),
      )}
    >
      <Icon className="size-3" strokeWidth={2.5} aria-hidden />
      {label}
    </span>
  )
}

export const KpiAwaitingEvent = () => (
  <div className="flex h-full min-h-0 flex-col">
    <p className="text-muted-foreground text-sm">
      <Trans>Pick an event to start</Trans>
    </p>
    <svg aria-hidden viewBox="0 0 100 24" preserveAspectRatio="none" className="mt-3 min-h-0 w-full flex-1 text-faint">
      <path
        d="M0 18 C 12 17, 18 9, 30 11 S 48 19, 60 13 S 82 5, 100 7"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeDasharray="4 4"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  </div>
)

export const KpiTile = ({
  tile,
  currentSeries,
  aggregationFor,
  formula,
  compare,
  formatValue,
  formatDate,
  metadata,
  lowerIsBetter,
  lightMetric,
  zeroWhenEmpty = false,
  noneYet,
  pending = false,
}: KpiTileProps) => {
  const current = useMemo(() => {
    if (formula) return formula.current.total
    return zeroWhenEmpty && currentSeries.length === 0 ? 0 : summarize(currentSeries, aggregationFor)
  }, [formula, currentSeries, aggregationFor, zeroWhenEmpty])
  const prior = useMemo(() => {
    if (!compare || !('series' in compare)) return undefined
    return formula ? formula.prior : summarize(compare.series, aggregationFor)
  }, [formula, compare, aggregationFor])
  const tone = useMemo(() => evaluateThresholds(current, tile.thresholds), [current, tile.thresholds])

  // With no threshold tone it is body ink. The accent strip is the affordance for the header's chosen
  // color, so data state (tone) stays the only thing that recolors the number.
  const numberColor = tone === null ? undefined : toneTextClass(tone)
  const delta = prior !== undefined ? formatDelta(current, prior) : null

  const sparkPoints = useMemo(() => formula?.current.points ?? currentSeries[0]?.points ?? [], [formula, currentSeries])
  const showSparkline = tile.visualization?.hideSparkline !== true && sparkPoints.length >= 2
  // The sparkline draws only the first series, while the headline totals them all. A formula draws in both.
  const readout = showSparkline && (formula !== undefined || currentSeries.length === 1)
  const hover = useSparklineHover()
  const hovered = readout && hover.index !== null ? sparkPoints[hover.index] : undefined

  // Sparkline hue tracks the trend vs the comparison period; neutral when there
  // is nothing to compare against.
  let sparkColor = 'text-faint'
  if (prior !== undefined && Number.isFinite(prior)) {
    sparkColor = (lowerIsBetter ? current <= prior : current >= prior) ? 'text-positive' : 'text-negative'
  }

  const contextParts = [compare && !('error' in compare) ? compare.label : null, metadata].filter(Boolean)

  const deltaRow = (badge: ReactNode, className?: string) => (
    <div className={cn('flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1', className)}>
      {badge}
      {contextParts.length > 0 ? (
        <span className="text-xs text-muted-foreground">{contextParts.join(' · ')}</span>
      ) : null}
    </div>
  )

  const compareRow =
    compare && 'error' in compare ? (
      <div className="text-xs text-muted-foreground">
        <CompareUnavailable label={compare.label} retry={compare.retry} />
      </div>
    ) : compare && 'pending' in compare ? (
      // Holds the row's space while the comparison loads, so the tile doesn't grow when it lands.
      deltaRow(<DeltaBadge pct={0} label="0.0%" />, 'invisible')
    ) : compare ? (
      deltaRow(delta && <DeltaBadge pct={delta.pct} label={delta.label} lowerIsBetter={lowerIsBetter} />)
    ) : contextParts.length > 0 ? (
      <span className="text-xs text-muted-foreground">{contextParts.join(' · ')}</span>
    ) : null

  // A KPI prints its value in full, with the text its tile adds, so no one size fits every figure: one too wide for
  // its tile shrinks to fit. A hovered bucket keeps the size of the whole range's figure unless it needs more room, or
  // the number would jump as the pointer moves.
  const whole = formatValue(current)
  const figure = hovered ? formatValue(hovered.value) : whole
  const fit = `${(100 / Math.max(figureEms(whole), figureEms(figure))).toFixed(1)}cqi`

  // A bucket's value isn't the window's, so the window's tone and compare row step aside. The row keeps its space so
  // the sparkline doesn't resize under the pointer.
  const headline = (
    <div className="flex shrink-0 items-baseline justify-between gap-3">
      <div
        style={{ '--fit': fit } as CSSProperties}
        className={cn(
          'max-w-full shrink-0 truncate font-title tracking-tight tabular-nums',
          lightMetric
            ? 'text-[clamp(0.75rem,var(--fit),2.25rem)] leading-10'
            : 'text-[clamp(0.75rem,var(--fit),1.875rem)] leading-9',
          !hovered && numberColor,
        )}
      >
        {pending ? <PendingFigure /> : figure}
      </div>
      {hovered?.time ? (
        <span className="truncate text-xs tabular-nums text-muted-foreground">
          {formatDate(timestampDate(hovered.time))}
        </span>
      ) : null}
    </div>
  )
  const summary = noneYet ? (
    // In place of a comparison. A long name makes three lines of it, which the smallest tile holds once the gap above
    // them gives way.
    <>
      {headline}
      <div className="h-2" />
      <p className="line-clamp-3 shrink-0 text-xs text-muted-foreground wrap-anywhere">{noneYet}</p>
    </>
  ) : (
    <div className="space-y-2">
      {headline}
      {compareRow ? <div className={hovered ? 'invisible' : undefined}>{compareRow}</div> : null}
    </div>
  )

  if (!showSparkline) {
    return <div className="@container flex h-full min-h-0 flex-col justify-center">{summary}</div>
  }

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      {summary}
      <div aria-hidden className={`mt-3 min-h-0 flex-1 ${sparkColor}`}>
        <Sparkline points={sparkPoints} {...(readout ? hover.sparklineProps : undefined)} />
      </div>
    </div>
  )
}

// baseline='min' scales to the data's own range, emphasizing shape. baseline='zero' floors it at 0 so a near-constant
// metric reads flat instead of amplifying its noise; the traffic cards use it to match their 0-based main chart.
// strokeWidth and fillOpacity are what it has in Pug. A theme that sets its big charts' line and fill sets these too.
export const Sparkline = ({
  points,
  baseline = 'min',
  strokeWidth = 1.75,
  fillOpacity = 0.22,
  hoverIndex,
  onHoverChange,
}: {
  points: { value: number }[]
  baseline?: 'min' | 'zero'
  strokeWidth?: number
  fillOpacity?: number
  hoverIndex?: number | null
  onHoverChange?: (index: number | null, datum: unknown) => void
}) => {
  const { line, area } = useAtomValue(themeStyleAtom)
  // An svg unmounted under the pointer never gets its pointerleave, so the caller's hover would outlive it.
  useEffect(() => () => onHoverChange?.(null, null), [onHoverChange])
  const floor = baseline === 'zero' ? 0 : undefined
  // The vendored domain centers a flat series, which would float an all-zero window off the floor.
  const ceiling = points.every(p => p.value === 0) ? 1 : undefined

  return (
    <ParentSize>
      {({ width, height }) => (
        <AreaSparkline
          data={points}
          dataKey="value"
          width={width}
          height={height}
          color="currentColor"
          strokeWidth={strokeWidth * ((line ?? TODAYS_LINE) / TODAYS_LINE)}
          fillOpacity={area ?? fillOpacity}
          padding={0}
          yDomain={[floor, ceiling]}
          crosshair="gradient"
          // Edge to edge, so a dot on the first, last or lowest bucket would be cut in half by the tile.
          dot={false}
          interactive={onHoverChange !== undefined}
          hoverIndex={hoverIndex}
          onHoverChange={onHoverChange}
        />
      )}
    </ParentSize>
  )
}
