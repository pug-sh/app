import { t } from '@lingui/core/macro'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { type SortDirection, type SortValueKind, sortFlip } from '@/components/event-filters/sort-options'
import { cn } from '@/lib/utils'

// Both controls show the page's one sort and change it through the same handler, so they can't disagree.

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const
const ARROW = { asc: '↑', desc: '↓' } as const

// A button, not a clickable <th>, so the sort is reachable from the keyboard; without onClick the header is
// plain text. A right-aligned header puts its arrow before the label, so the label stays flush with the
// numbers under it.
export const SortHeader = ({
  label,
  direction,
  onClick,
  align = 'left',
  className,
}: {
  label: ReactNode
  direction: SortDirection | undefined
  onClick: (() => void) | undefined
  align?: 'left' | 'right'
  className: string
}) => {
  const thClassName = cn(
    'py-2 font-medium whitespace-nowrap',
    align === 'right' ? 'text-right' : 'text-left',
    className,
  )
  if (!onClick) return <th className={thClassName}>{label}</th>

  // aria-sort already announces the direction; in the name the arrow is only noise.
  const arrow = direction && (
    <span aria-hidden="true" className={align === 'right' ? 'mr-1' : 'ml-1'}>
      {ARROW[direction]}
    </span>
  )
  return (
    <th aria-sort={direction && ARIA_SORT[direction]} className={thClassName}>
      {/* uppercase again: the UA stylesheet resets text-transform on buttons, and preflight doesn't undo it. */}
      <button
        type="button"
        onClick={onClick}
        className={cn('uppercase cursor-pointer hover:text-foreground', direction && 'text-foreground')}
      >
        {align === 'right' && arrow}
        {label}
        {align === 'left' && arrow}
      </button>
    </th>
  )
}

// A sort off the page's default, among the filter chips that also shape the list, and removed like them. A
// page shows it only off its default, which a header's arrow already says. The chip leads with the headers'
// arrow, faint like a filter chip's operator, in the shaded slot where a filter chip names its property: the
// arrow alone says it is a sort. It flips the direction, and its title says the direction in words, on hover
// and as its name. A property's name is set in mono, as everywhere else it appears.
export const SortChip = ({
  label,
  mono,
  direction,
  valueKind,
  onFlip,
  onRemove,
}: {
  label: ReactNode
  mono: boolean
  direction: SortDirection
  valueKind: SortValueKind
  onFlip: () => void
  onRemove: () => void
}) => {
  return (
    <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
      <button
        type="button"
        title={sortFlip(valueKind, direction)}
        onClick={onFlip}
        className="px-2 shrink-0 h-full flex items-center text-faint bg-muted/50 hover:text-foreground hover:bg-muted transition-colors"
      >
        <span aria-hidden="true">{ARROW[direction]}</span>
      </button>
      <span
        translate={mono ? 'no' : undefined}
        className={cn('px-2 h-full min-w-0 flex items-center', mono && 'font-mono')}
      >
        {/* In an element of its own, or flex would drop the spaces between a sentence and the name in it. */}
        <span className="truncate" title={typeof label === 'string' ? label : undefined}>
          {label}
        </span>
      </span>
      <button
        type="button"
        aria-label={t`Remove sort`}
        onClick={onRemove}
        className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
      >
        <X className="w-3 h-3" />
      </button>
    </span>
  )
}
