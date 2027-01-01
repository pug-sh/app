import { plural, t } from '@lingui/core/macro'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import type { NamedFigures } from './number-line'

/**
 * Stands for the numbers that a tile has no room for, and opens all of them. Paper and a picture say how many they are.
 */
export const MoreNumbers = ({
  numbers,
  shown,
  className,
}: {
  numbers: NamedFigures[]
  shown: number
  className?: string
}) => {
  const extra = numbers.length - shown
  if (extra <= 0) return null
  const leftOut = plural(extra, { other: '# more not shown' })
  return (
    <div className={cn('flex h-5 items-center', className)}>
      <Popover>
        <PopoverTrigger
          aria-label={leftOut}
          className="relative cursor-pointer whitespace-nowrap text-xs text-link underline-offset-4 hover:underline aria-expanded:underline any-pointer-coarse:after:absolute any-pointer-coarse:after:-inset-x-3 any-pointer-coarse:after:-inset-y-3.5 print:hidden"
        >
          {t`+${extra} more`}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={t`All numbers`}
          className="max-h-(--available-height) w-auto max-w-(--available-width) overflow-auto p-3"
        >
          <table className="text-xs">
            <tbody>
              {numbers.map(({ name, dot, headline, unit, stats, growth }, i) => (
                <tr key={i} className="*:py-0.75 *:pr-4 *:align-baseline *:last:pr-0">
                  <th scope="row" className="text-left font-normal">
                    <span className="flex min-w-24 items-baseline gap-2">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />
                      <span translate="no" className="wrap-anywhere">
                        {name}
                      </span>
                    </span>
                  </th>
                  <td className="whitespace-nowrap text-right">
                    <span className="text-sm font-medium tabular-nums">{headline}</span>
                    {unit ? <span className="ml-1 text-muted-foreground">{unit}</span> : null}
                  </td>
                  {[...stats, ...(growth ? [growth] : [])].map(({ label, value }, place) => (
                    <td key={place} className="whitespace-nowrap text-right text-muted-foreground tabular-nums">
                      {label ? <span className="mr-0.5 text-faint">{label}</span> : null}
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </PopoverContent>
      </Popover>
      <p data-for-control className="hidden text-xs text-muted-foreground print:block">
        {leftOut}
      </p>
    </div>
  )
}
