import { Trans } from '@lingui/react/macro'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

// Grey rows under a table's real head until its first answer. `className` sets a row's height, and `blocks` each
// column's block, or the two side by side.
export const SkeletonRows = ({
  className,
  blocks,
  rows = 12,
}: {
  className: string
  blocks: readonly (string | readonly string[])[]
  rows?: number
}) => (
  <tbody>
    {Array.from({ length: rows }, (_, row) => (
      <tr key={row} className={cn('border-b border-border/50', className)}>
        {blocks.map((block, column) => (
          <td key={column}>
            {row === 0 && column === 0 && (
              <span className="sr-only">
                <Trans>Loading</Trans>
              </span>
            )}
            <div className="flex items-center gap-3">
              {[block].flat().map(part => (
                <Skeleton key={part} className={cn('bg-muted-foreground/15', part)} />
              ))}
            </div>
          </td>
        ))}
      </tr>
    ))}
  </tbody>
)
