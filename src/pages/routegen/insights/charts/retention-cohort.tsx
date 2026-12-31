import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import type { CSSProperties } from 'react'
import {
  Granularity,
  type RetentionCohort as RetentionCohortProto,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { NotLoadedPrint } from '@/components/not-loaded-print'
import { Skeleton } from '@/components/ui/skeleton'
import { heatShadesAtom } from '@/data/theme.atoms'
import { useNearScreen } from '@/hooks/use-near-screen'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, formatShare } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { cohortName } from '../helpers'
import { likelyShare } from '../likely-range'
import { rowHead, shadeOf } from '../retention-totals'
import { shareInCell } from '../value-format'
import { fmtInZone, yearIn } from './helpers'
import { cohortShares, countColumns, type RetentionBucket, topShare } from './retention-buckets'
import { ShadeKey } from './shade-key'

// A cohort cell with no value yet: a faint well, not a shade.
const EMPTY_CELL_STYLE = {
  backgroundColor: 'color-mix(in oklab, var(--muted) 35%, transparent)',
  color: 'var(--muted-foreground)',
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

type DrawnRow = { label: string; size: number; cells: ReturnType<typeof cohortShares> }

const cellTitle = ({ label, size, cells }: DrawnRow, column: number, startIsReturn: boolean) => {
  const cell = cells[column]
  if (!cell) return t`${label} · N/A`
  const likely = likelyShare(cell.share, size, startIsReturn && column === 0)
  return [label, cell.name, formatShare(cell.share), likely].filter(Boolean).join(' · ')
}

// Two columns that stand still would cover the values in a narrow box (`@max-2xl`), so there the first one holds both.
// The box's `@container` is the tile's or the page's: one in here would cut off the exported picture in Safari before
// 18.4.
export const RetentionCohort = ({
  cohorts,
  buckets,
  granularity,
  timeZone,
  startIsReturn,
  compact = false,
  held = false,
  top = topShare(cohorts),
}: {
  cohorts: RetentionCohortProto[]
  buckets: RetentionBucket[]
  granularity: Granularity
  timeZone: string
  // Whether everybody is back at the start, whoever they are.
  startIsReturn: boolean
  // In a tile, which has no CSV to download.
  compact?: boolean
  // Leaves the rows out until the page has scrolled near the table.
  held?: boolean
  // The share for the darkest shade, where other tables go by it too.
  top?: number
}) => {
  const { near, watch } = useNearScreen(() => !held, false)
  const shades = useAtomValue(heatShadesAtom)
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
    <div ref={watch} className="mt-4 flex max-h-[calc(100%-1rem)] flex-col" data-keeps-width>
      {/* Caption sits outside the scroll region so it stays put when the table is
          scrolled horizontally or vertically: only the table below scrolls. */}
      <div className="px-3 py-2 border-b border-border bg-muted/15 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            <Trans>Came back</Trans>
          </p>
          {top > 0 && <ShadeKey />}
        </div>
        <p data-columns-cut className="hidden text-xs text-muted-foreground print:block">
          {compact ? (
            <Trans>Not every column fits on the paper.</Trans>
          ) : (
            <Trans>Not every column fits on the paper. Download the CSV to see them all.</Trans>
          )}
        </p>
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
                {rowHead(granularity)}
              </th>
              <th className="sticky left-55 z-20 bg-background py-2 px-2 text-left text-xs uppercase tracking-wider text-muted-foreground font-medium min-w-27.5 border-r border-border/60 @max-2xl:hidden">
                <Trans context="how many">People</Trans>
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
                  return (
                    <td key={ci} className="py-1.5 px-1.5">
                      <div
                        className="h-8 rounded-[6px] text-xs tabular-nums flex items-center justify-end px-2"
                        style={cell ? shades[shadeOf(cell.share, top)] : EMPTY_CELL_STYLE}
                        title={cellTitle(row, ci, startIsReturn)}
                      >
                        {cell ? shareInCell(cell.share) : '–'}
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
