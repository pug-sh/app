import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { type SortDirection, type SortValueKind, sortDirectionLabel } from '@/components/event-filters/sort-options'
import { cn } from '@/lib/utils'
import {
  DEFAULT_PROFILE_SORT,
  flipProfileSort,
  PROFILE_SORT_COLUMNS,
  type ProfileSort,
  type ProfileSortColumn,
  sameProfileSort,
} from './_sort'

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

const columnLabel = (column: ProfileSortColumn) =>
  PROFILE_SORT_COLUMNS.find(option => option.id === column)?.label ?? column

// A sort off the default, among the filter chips that also shape the list, and removed like them. The
// default shows no chip: the Last Seen header's arrow already says it. The direction is the headers' arrow, on
// a button that flips it. It is the chip's only mark of direction, so it is muted rather than faint like a
// filter chip's operator: faint falls short of AA contrast. Its title says it in words, on hover and as the
// button's name.
export const SortChip = ({
  sort,
  valueKind,
  onSort,
}: {
  sort: ProfileSort
  valueKind: SortValueKind
  onSort: (next: ProfileSort) => void
}) => {
  if (sameProfileSort(sort, DEFAULT_PROFILE_SORT)) return null

  const { key, direction } = sort
  const phrase = sortDirectionLabel(valueKind, direction)
  const flipped = flipProfileSort(sort)
  const flippedPhrase = sortDirectionLabel(valueKind, flipped.direction)

  return (
    <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
      <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">sort</span>
      {key.kind === 'property' ? (
        <span className="px-2 h-full flex items-center font-mono">{key.property}</span>
      ) : (
        <span className="px-2 h-full flex items-center">{columnLabel(key.column)}</span>
      )}
      <button
        type="button"
        title={`${phrase}, sort ${flippedPhrase} instead`}
        onClick={() => onSort(flipped)}
        className="px-1.5 h-full flex items-center text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
      >
        <span aria-hidden="true">{ARROW[direction]}</span>
      </button>
      <button
        type="button"
        aria-label="Remove sort"
        onClick={() => onSort(DEFAULT_PROFILE_SORT)}
        className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
      >
        <X className="w-3 h-3" />
      </button>
    </span>
  )
}
