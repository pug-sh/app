import { cn } from '@/lib/utils'
import type { ChartFigures } from './figures'

export type NamedFigures = ChartFigures & { name: string; dot?: string }

/**
 * A number and its name, for a line that holds both. In a list with a column for each of the two, the names stand under
 * one another.
 */
export const NumberLine = ({
  figures: { name, dot, headline, unit, growth },
  light,
}: {
  figures: NamedFigures
  light: boolean
}) => (
  <>
    <span className="flex shrink-0 items-center gap-2">
      <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />
      <span
        className={cn('whitespace-nowrap text-sm tabular-nums text-foreground', light ? 'font-normal' : 'font-medium')}
      >
        {headline}
      </span>
      {unit ? <span className="-ml-1 whitespace-nowrap text-xs text-muted-foreground">{unit}</span> : null}
    </span>
    <span className="flex min-w-0 items-center text-xs text-muted-foreground">
      <span translate="no" className="truncate">
        {name}
      </span>
      {growth ? (
        // Its gap goes with it where there is no room for it, or the name would be cut for nothing.
        <span className="max-w-[calc((100cqw_-_var(--growth-track)_+_1px)*999)] shrink-0 overflow-hidden whitespace-nowrap tabular-nums">
          <span className="pl-2">{growth.value}</span>
        </span>
      ) : null}
    </span>
  </>
)
