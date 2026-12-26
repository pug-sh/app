import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { CSSProperties } from 'react'
import {
  Granularity,
  type RetentionCohort as RetentionCohortProto,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { NotLoadedPrint } from '@/components/not-loaded-print'
import { Skeleton } from '@/components/ui/skeleton'
import { useNearScreen } from '@/hooks/use-near-screen'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, formatPercent, formatShare } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { cohortName } from '../helpers'
import { fmtInZone, yearIn } from './helpers'
import { cohortShares, countColumns, type RetentionBucket } from './retention-buckets'

// Whole from 1.0% on and to a tenth below it, so that someone who came back never reads as 0%.
const inCell = (share: number) => (share > 0 && share < 0.95 ? formatShare(share) : formatPercent(share))

// Value-intensity stops, low to high. Fill and text come from the theme's heat ramp (heat-1 to heat-7
// and heat-1-ink to heat-7-ink), with each stop's ink already picked for contrast by the registry.
const HEAT_THRESHOLDS = [10, 20, 35, 50, 65, 80]

export const heatStop = (value: number) => 1 + HEAT_THRESHOLDS.filter(min => value >= min).length

// A cohort cell with no value yet: a faint well, not a heat step.
const EMPTY_CELL_STYLE = {
  backgroundColor: 'color-mix(in oklab, var(--muted) 35%, transparent)',
  color: 'var(--muted-foreground)',
}

export const heatStyle = (value: number) => {
  const stop = heatStop(value)
  return { backgroundColor: `var(--heat-${stop})`, color: `var(--heat-${stop}-ink)` }
}

const formatCohortLabel = (value: string, granularity: Granularity, timeZone: string, narrow = false) => {
  const trimmed = value.trim()
  if (!trimmed) return '–'
  const parsed = new Date(trimmed)
  if (!Number.isNaN(parsed.getTime())) {
    const withYear = !narrow || yearIn(parsed, timeZone) !== yearIn(new Date(), timeZone)
    return fmtInZone(parsed, timeZone, {
      ...(withYear && { year: 'numeric' }),
      month: 'short',
      day: 'numeric',
      ...(granularity === Granularity.HOUR && { hour: '2-digit', minute: '2-digit', hour12: false }),
    })
  }
  return trimmed
}

// Two columns that stand still would cover the values in a narrow box (`@max-2xl`), so there the first one holds both.
// The box's `@container` is the tile's or the page's: one in here would cut off the exported picture in Safari before
// 18.4.
export const RetentionCohort = ({
  cohorts,
  buckets,
  granularity,
  timeZone,
  held = false,
}: {
  cohorts: RetentionCohortProto[]
  buckets: RetentionBucket[]
  granularity: Granularity
  timeZone: string
  // Leaves the rows out until the page has scrolled near the table.
  held?: boolean
}) => {
  const { near, watch } = useNearScreen(() => !held, false)
  if (cohorts.length === 0) return null

  const columnCount = countColumns(cohorts, buckets)
  const drawnRows = (near ? cohorts : []).map((c, i) => {
    const name = c.cohort || cohortName(i + 1)
    return {
      dot: getSeriesColor(name, i).dot,
      label: formatCohortLabel(name, granularity, timeZone),
      narrowLabel: formatCohortLabel(name, granularity, timeZone, true),
      size: Math.max(0, Math.round(c.cohortSize)),
      cells: cohortShares(c, buckets),
    }
  })

  return (
    // On paper nobody can scroll to the columns that a narrower page has no room for.
    <div ref={watch} className="mt-4 flex flex-col max-h-full" data-keeps-width>
      {/* Caption sits outside the scroll region so it stays put when the table is
          scrolled horizontally or vertically: only the table below scrolls. */}
      <div className="px-3 py-2 border-b border-border bg-muted/15 flex items-center justify-between gap-3 shrink-0">
        <p className="text-xs text-muted-foreground">
          <Trans>Retention by cohort</Trans>
        </p>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>
            <Trans>Low</Trans>
          </span>
          {[1, 2, 3, 4, 6].map(stop => (
            <span key={stop} className="w-4 h-2 rounded-xs" style={{ backgroundColor: `var(--heat-${stop})` }} />
          ))}
          <span>
            <Trans>High</Trans>
          </span>
        </div>
      </div>
      <div className="overflow-auto min-h-0">
        <table
          className={cn(
            'w-full min-w-170 @max-2xl:min-w-0',
            '@max-2xl:[&_th+th]:min-w-15 @max-2xl:[&_th+th]:px-2',
            '@max-2xl:[&_td+td]:p-px @max-2xl:[&_td+td>div]:h-10 @max-2xl:[&_td+td>div]:rounded-[4px]',
          )}
        >
          <thead>
            <tr className="border-b border-border bg-muted/20">
              <th className="sticky left-0 z-20 bg-background py-2 px-3 text-left text-xs uppercase tracking-wider text-muted-foreground font-medium min-w-55 @max-2xl:w-26 @max-2xl:min-w-26">
                <Trans>Cohort</Trans>
              </th>
              <th className="sticky left-55 z-20 bg-background py-2 px-2 text-left text-xs uppercase tracking-wider text-muted-foreground font-medium min-w-27.5 border-r border-border/60 @max-2xl:hidden">
                <Trans>Total profiles</Trans>
              </th>
              {Array.from({ length: columnCount }).map((_, col) => (
                <th
                  key={col}
                  className="py-2 px-3 text-right text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  {col === 0 ? t`Start` : `+${col}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!near && (
              <tr>
                <td colSpan={columnCount + 2} data-not-drawn className="p-0 print:p-3">
                  {/* A row is 2.75rem and a line, which the last one lacks. In a narrow box it is 2.5rem and 2px. */}
                  <Skeleton
                    className="h-(--wide) animate-none rounded-none bg-muted-foreground/8 @max-2xl:h-(--narrow) print:hidden"
                    style={
                      {
                        '--wide': `calc(${cohorts.length * 2.75}rem + ${cohorts.length - 1}px)`,
                        '--narrow': `calc(${cohorts.length * 2.5}rem + ${cohorts.length * 2}px)`,
                      } as CSSProperties
                    }
                  />
                  <NotLoadedPrint />
                </td>
              </tr>
            )}
            {drawnRows.map((row, ri) => (
              <tr key={ri} className="border-b last:border-b-0 border-border/50 @max-2xl:border-b-0">
                <td className="sticky left-0 z-10 bg-background py-2 px-3 text-xs text-foreground whitespace-nowrap min-w-55 @max-2xl:w-26 @max-2xl:min-w-26 @max-2xl:py-1">
                  <div className="inline-flex items-center gap-1.5 @max-2xl:hidden">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.dot }} />
                    <span>{row.label}</span>
                  </div>
                  <div className="hidden @max-2xl:block">
                    <p>{row.narrowLabel}</p>
                    <p className="text-muted-foreground tabular-nums">
                      {plural(row.size, { one: '# person', other: '# people' })}
                    </p>
                  </div>
                </td>
                <td className="sticky left-55 z-10 bg-background py-2 px-2 text-left text-xs tabular-nums text-muted-foreground min-w-27.5 border-r border-border/60 @max-2xl:hidden">
                  {formatCount(row.size)}
                </td>
                {Array.from({ length: columnCount }).map((_, ci) => {
                  const cell = row.cells[ci]
                  const { label } = row
                  const title = cell ? `${label} · ${cell.name} · ${formatShare(cell.share)}` : t`${label} · N/A`
                  return (
                    <td key={ci} className="py-1.5 px-1.5">
                      <div
                        className="h-8 rounded-[6px] text-xs tabular-nums flex items-center justify-end px-2"
                        style={cell ? heatStyle(cell.share) : EMPTY_CELL_STYLE}
                        title={title}
                      >
                        {cell ? inCell(cell.share) : '–'}
                      </div>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
