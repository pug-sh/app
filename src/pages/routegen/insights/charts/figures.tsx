import { Fragment, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// A label can have a name in it, which is an element of its own.
type Stat = { label?: ReactNode; value: string }

const keyOf = ({ label, value }: Stat) => (typeof label === 'string' ? label : value)

export type ChartFigures = {
  headline: string
  unit?: string
  stats: Stat[]
  // Of the trend line, or that there is no clear one.
  growth?: Stat
  // Since the earlier period, and what it is worth. It has the room of the longest one before its value is known.
  change?: { label: string; longest: string; value?: string; hint?: string }
}

const Dot = () => <span className="text-muted-foreground/30"> · </span>

const SmallFigure = ({ label, value }: Stat) => (
  <>
    {label ? <span className="mr-0.5 text-faint">{label}</span> : null}
    <span className="text-muted-foreground tabular-nums">{value}</span>
  </>
)

// The figures over one series: what it comes to, and what puts that in context. A tile is headed with the name already,
// unless it is `named` here. The small line is cut where it is too long, unless it `wraps`, each figure whole.
export const Figures = ({
  figures: { headline, unit, stats, growth, change },
  name,
  dot,
  compact = false,
  named = !compact,
  wraps = false,
  className,
}: {
  figures: ChartFigures
  name: string
  dot?: string
  compact?: boolean
  named?: boolean
  wraps?: boolean
  className?: string
}) => {
  const context = stats.map((stat, i) =>
    wraps ? (
      <Fragment key={keyOf(stat)}>
        {/* With the dot glued to it, or the dot would have a line to itself after a figure that takes two. */}
        <span className="inline-block">
          <SmallFigure {...stat} />
          {i < stats.length - 1 && <span className="text-muted-foreground/30">{'\u00a0·'}</span>}
        </span>{' '}
      </Fragment>
    ) : (
      <Fragment key={keyOf(stat)}>
        {i > 0 && <Dot />}
        <SmallFigure {...stat} />
      </Fragment>
    ),
  )
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      {named && (
        <div className="flex items-center gap-1.5">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: dot }} />
          <span translate="no" className="truncate text-[12px] font-medium text-muted-foreground">
            {name}
          </span>
        </div>
      )}
      <div className={cn('flex items-center', compact ? 'gap-2' : 'gap-0')}>
        {!named && <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />}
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
      {change || wraps ? (
        // As high as the other while it's one line.
        <p className="-my-0.5 text-xs leading-4">
          {context}
          {growth ? (
            <>
              <Dot />
              <span className="inline-block">
                <SmallFigure {...growth} />
              </span>
            </>
          ) : null}
          {change ? (
            <>
              {(stats.length > 0 || growth) && (
                <span className={cn('text-muted-foreground/30', !change.value && 'invisible')}> · </span>
              )}
              {/* On top of the longest it can be, so the line breaks at the same place with and without it. */}
              <span className="inline-grid tabular-nums *:[grid-area:1/1]">
                <span className="invisible">
                  {change.label} {change.longest}
                </span>
                {change.value ? (
                  <span>
                    <span className="text-faint">{change.label}</span>{' '}
                    <span title={change.hint} className="text-muted-foreground">
                      {change.value}
                    </span>
                  </span>
                ) : null}
              </span>
            </>
          ) : null}
        </p>
      ) : (
        // One line high, with room for the tails of its letters. Where the others leave a growth none, it wraps out of
        // sight, whole.
        <p className="-my-0.5 flex h-4 flex-wrap overflow-hidden text-xs leading-4">
          <span className="max-w-full truncate">{context}</span>
          {growth ? (
            <span className="whitespace-pre">
              <Dot />
              <SmallFigure {...growth} />
            </span>
          ) : null}
        </p>
      )}
    </div>
  )
}
