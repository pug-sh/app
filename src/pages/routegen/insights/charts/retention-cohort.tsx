import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  Granularity,
  type RetentionCohort as RetentionCohortProto,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { NotLoadedPrint } from '@/components/not-loaded-print'
import { Skeleton } from '@/components/ui/skeleton'
import { useNearScreen } from '@/hooks/use-near-screen'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, formatPercent, formatShare } from '@/lib/intl'
import { cohortName } from '../helpers'
import { fmtInZone } from './helpers'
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

const formatCohortLabel = (value: string, granularity: Granularity, timeZone: string) => {
  const trimmed = value.trim()
  if (!trimmed) return '–'
  const parsed = new Date(trimmed)
  if (!Number.isNaN(parsed.getTime())) {
    return fmtInZone(parsed, timeZone, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      ...(granularity === Granularity.HOUR && { hour: '2-digit', minute: '2-digit', hour12: false }),
    })
  }
  return trimmed
}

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
  const drawnRows = (near ? cohorts : []).map((c, i) => ({
    label: c.cohort || cohortName(i + 1),
    size: Math.max(0, Math.round(c.cohortSize)),
    cells: cohortShares(c, buckets),
  }))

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
        <table className="w-full min-w-170">
          <thead>
            <tr className="border-b border-border bg-muted/20">
              <th className="sticky left-0 z-20 bg-background py-2 px-3 text-left text-xs uppercase tracking-wider text-muted-foreground font-medium min-w-55">
                <Trans>Cohort</Trans>
              </th>
              <th className="sticky left-55 z-20 bg-background py-2 px-2 text-left text-xs uppercase tracking-wider text-muted-foreground font-medium min-w-27.5 border-r border-border/60">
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
                  {/* A row is 2.75rem and a line, which the last one lacks. */}
                  <Skeleton
                    className="animate-none rounded-none bg-muted-foreground/8 print:hidden"
                    style={{ height: `calc(${cohorts.length * 2.75}rem + ${cohorts.length - 1}px)` }}
                  />
                  <NotLoadedPrint />
                </td>
              </tr>
            )}
            {drawnRows.map((row, ri) => (
              <tr key={ri} className="border-b last:border-b-0 border-border/50">
                <td className="sticky left-0 z-10 bg-background py-2 px-3 text-xs text-foreground whitespace-nowrap min-w-55">
                  <div className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: getSeriesColor(row.label, ri).dot }}
                    />
                    <span>{formatCohortLabel(row.label, granularity, timeZone)}</span>
                  </div>
                </td>
                <td className="sticky left-55 z-10 bg-background py-2 px-2 text-left text-xs tabular-nums text-muted-foreground min-w-27.5 border-r border-border/60">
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
