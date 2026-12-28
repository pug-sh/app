import { Fragment } from 'react'
import { cn } from '@/lib/utils'

export type ChartFigures = {
  headline: string
  unit?: string
  stats: { label: string; value: string }[]
  // Since the earlier period, and what it is worth. A pending one only takes its room, so the chart below never moves.
  change?: { label: string; value: string; hint?: string; pending: boolean }
}

// The figures over one series: what it comes to, and what puts that in context. A tile is headed with the name already.
export const Figures = ({
  figures: { headline, unit, stats, change },
  name,
  dot,
  compact = false,
  className,
}: {
  figures: ChartFigures
  name: string
  dot?: string
  compact?: boolean
  className?: string
}) => (
  <div className={cn('min-w-0 space-y-1', className)}>
    {!compact && (
      <div className="flex items-center gap-1.5">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: dot }} />
        <span translate="no" className="truncate text-[12px] font-medium text-muted-foreground">
          {name}
        </span>
      </div>
    )}
    <div className={cn('flex items-center', compact ? 'gap-2' : 'gap-0')}>
      {compact && <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />}
      <p
        className={cn(
          'whitespace-nowrap tracking-tight tabular-nums text-foreground',
          'font-medium',
          compact ? 'text-lg' : 'text-[22px]',
        )}
      >
        {headline}
      </p>
      {unit ? (
        <span className={cn('self-end pb-0.5 text-xs text-muted-foreground', !compact && 'ml-1.5')}>{unit}</span>
      ) : null}
    </div>
    {/* As high as the other while it's one line. */}
    <p className={cn('text-xs', change ? '-my-0.5 leading-4' : 'truncate leading-none')}>
      {stats.map((stat, i) => (
        <Fragment key={stat.label}>
          {i > 0 && <span className="text-muted-foreground/30"> · </span>}
          <span className="text-faint">{stat.label}</span>
          <span className="ml-0.5 text-muted-foreground tabular-nums">{stat.value}</span>
        </Fragment>
      ))}
      {change ? (
        <span className={change.pending ? 'invisible' : undefined}>
          <span className="text-muted-foreground/30"> · </span>
          <span className="inline-block">
            <span className="text-faint">{change.label}</span>{' '}
            <span title={change.hint} className="text-muted-foreground tabular-nums">
              {change.value}
            </span>
          </span>
        </span>
      ) : null}
    </p>
  </div>
)
