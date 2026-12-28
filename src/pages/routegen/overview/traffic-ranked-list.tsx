import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import ProjectLink from '@/components/project-link'
import { Skeleton } from '@/components/ui/skeleton'
import { themeStyleAtom } from '@/data/theme.atoms'
import { barInks } from '@/lib/bar-inks'
import { getIndexedColor } from '@/lib/event-colors'
import { compactNumber } from '@/lib/format'
import { chartEntry } from '@/lib/insights-link'
import { formatDecimal, formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { RankedRow } from './traffic-breakdown'

// Ranked list for the traffic breakdown panels, in the "row is the bar" style: each row carries a
// left-anchored fill sized to its share of the top value, the label reading over it and the value +
// share pinned right. Takes resolved RankedRows, so top-K and session breakdowns render identically.
export const TrafficRankedList = <Row extends RankedRow>({
  rows,
  showShare = false,
  onRowClick,
  rowHref,
  onRowOpen,
  isActive,
  renderLeading,
  formatLabel,
  dimensionLabel,
  metricControl,
}: {
  // Null until answered.
  rows: Row[] | null
  // The caller's promise that the rows add up to the whole, the tail in an $others row: over a cut list, a
  // share would mean % of shown.
  showShare?: boolean
  onRowClick?: (row: Row) => void
  // The chart a row opens, in place of a click handler. A row without one is plain.
  rowHref?: (row: Row) => string | undefined
  onRowOpen?: () => void
  isActive?: (row: Row) => boolean
  // Fixed-size slot before the label; return a same-size spacer for glyph-less rows so labels align.
  renderLeading?: (row: Row) => ReactNode
  // Display-only override (e.g. a country's name for its code); the raw label stays the filter/query key.
  formatLabel?: (row: Row) => string
  dimensionLabel?: string
  metricControl?: ReactNode
}) => {
  const { bars } = useAtomValue(themeStyleAtom)

  if (rows?.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-faint">
        <Trans>No data</Trans>
      </div>
    )
  }

  const head = dimensionLabel && (
    <div className="sticky top-0 z-20 mb-1 flex items-center gap-2 border-b border-border/50 bg-background px-2 pt-0.5 pb-1.5 text-xs font-medium tracking-wider text-muted-foreground uppercase">
      <span className="min-w-0 flex-1 truncate">{dimensionLabel}</span>
      {/* min-w, not w: a long metric name ("Screen views") right-aligns over the value column and
          borrows space from the dimension label rather than wrapping to a second line. */}
      <span className="flex min-w-20 shrink-0 items-center justify-end whitespace-nowrap">{metricControl}</span>
      {showShare && <span className="w-11 shrink-0 text-right">%</span>}
    </div>
  )

  if (!rows) {
    return (
      // As wide as a list beside its scrollbar, so the columns stay put when a long one lands.
      <div className="h-full overflow-hidden [scrollbar-gutter:stable]">
        {head}
        <span className="sr-only">
          <Trans>Loading</Trans>
        </span>
        {Array.from({ length: 10 }, (_, row) => (
          <div key={row} className="mb-0.5 flex h-7 items-center gap-1.5 px-2">
            {renderLeading && <Skeleton className="size-4 bg-muted-foreground/15" />}
            <Skeleton className="h-3 w-28 bg-muted-foreground/15" />
            <Skeleton className="ml-auto h-3 w-8 bg-muted-foreground/15" />
            {showShare && <Skeleton className="ml-3.5 h-3 w-8 bg-muted-foreground/15" />}
          </div>
        ))}
      </div>
    )
  }

  // The catch-all is often larger than every ranked row, so it doesn't set the scale.
  const ranked = rows.filter(row => !row.muted)
  const maxValue = Math.max(...(ranked.length > 0 ? ranked : rows).map(row => row.value), 0)
  const total = rows.reduce((sum, row) => sum + row.value, 0)

  return (
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden">
      {head}
      {rows.map((row, index) => {
        const active = isActive?.(row) ?? false
        const label = formatLabel ? formatLabel(row) : row.label
        const href = row.muted ? undefined : rowHref?.(row)
        const canClick = !!href || (!!onRowClick && !row.muted)
        const inks = row.muted ? undefined : barInks(bars)
        const fill = row.muted ? 'var(--muted-foreground)' : getIndexedColor(index).dot
        const barWidth = maxValue > 0 ? Math.min(Math.max((row.value / maxValue) * 100, 0.5), 100) : 0

        const content = (
          <>
            {/* Selection rail. Sits above the bar so it stays visible on a full-width one: the row tint
                alone disappears behind the top row's bar, which is exactly where selection matters most. */}
            {active && <span className="absolute inset-y-0 left-0 z-10 w-[3px] bg-link" />}
            <span
              className="absolute inset-y-0 left-0 rounded-md"
              style={{ width: `${barWidth}%`, background: fill, opacity: row.muted ? 0.12 : bars }}
            />
            <div className={cn('relative flex min-w-0 flex-1 items-center text-xs', renderLeading && 'gap-1.5')}>
              {renderLeading?.(row)}
              <span
                // A catch-all's label is our own.
                translate={row.muted ? undefined : 'no'}
                className={cn(
                  'block min-w-0 truncate',
                  row.muted && 'text-muted-foreground',
                  active && 'font-medium text-foreground',
                )}
                title={label}
              >
                {label}
              </span>
            </div>
            <span
              className="relative w-20 shrink-0 text-right text-xs font-medium tabular-nums"
              title={formatDecimal(row.value, 6)}
            >
              {compactNumber(row.value)}
            </span>
            {showShare && (
              <span className="relative w-11 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {total > 0 ? formatPercent((row.value / total) * 100, 1) : '–'}
              </span>
            )}
          </>
        )

        // Rows are separated by spacing, not rules, so each one reads as its own pill, which also lets
        // the selected row tint as a rounded block instead of a square band cutting across the list.
        // Hover is split by state: a shared hover would replace the selection tint with plain grey,
        // making a selected row look *less* selected while the pointer is on it.
        const rowClass = cn(
          'relative mb-0.5 flex w-full items-center gap-2 overflow-hidden rounded-md px-2 py-1.5 text-left transition-colors last:mb-0',
          active && 'bg-primary/10 dark:bg-primary/20',
          canClick && 'cursor-pointer',
          canClick && !active && 'hover:bg-muted/40',
          canClick && active && 'hover:bg-primary/15 dark:hover:bg-primary/25',
          !canClick && 'cursor-default',
        )

        if (href) {
          return (
            <ProjectLink
              key={row.key}
              href={href}
              state={chartEntry()}
              onClick={onRowOpen}
              className={rowClass}
              style={inks}
            >
              {content}
            </ProjectLink>
          )
        }
        if (canClick) {
          return (
            <button
              key={row.key}
              type="button"
              aria-pressed={active}
              onClick={() => onRowClick?.(row)}
              className={rowClass}
              style={inks}
            >
              {content}
            </button>
          )
        }
        return (
          <div key={row.key} className={rowClass} style={inks}>
            {content}
          </div>
        )
      })}
    </div>
  )
}
