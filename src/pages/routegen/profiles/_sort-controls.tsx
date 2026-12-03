import { ArrowDownWideNarrow } from 'lucide-react'
import { useState } from 'react'
import type { ProfileListSort } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { chipActiveClass, chipIdleClass, chipTriggerClass } from '@/lib/chip-styles'
import { cn } from '@/lib/utils'
import { DEFAULT_PROFILE_SORT, PROFILE_SORTS, type ProfileSortColumn } from './_sort'

// Both controls show the page's one sort and change it through the same handler, so they can't disagree.
type SortProps = {
  sort: ProfileListSort
  onSort: (next: ProfileListSort) => void
}

// The server sorts: the list is paged on its sort key, so ordering the loaded rows here would only
// reorder one page. A button, not a clickable <th>, so the sort is reachable from the keyboard. A
// column with no entry in PROFILE_SORTS has no server sort yet and stays plain text.
export const SortHeader = ({
  column,
  label,
  sort,
  onSort,
  className,
}: SortProps & { column: ProfileSortColumn; label: string; className: string }) => {
  const option = PROFILE_SORTS.find(o => o.column === column)
  const thClassName = cn('py-2 text-left font-medium whitespace-nowrap', className)
  if (!option) return <th className={thClassName}>{label}</th>

  const active = option.sort === sort
  return (
    <th aria-sort={active ? 'descending' : undefined} className={thClassName}>
      {/* uppercase again: the UA stylesheet resets text-transform on buttons, and preflight doesn't undo it. */}
      <button
        type="button"
        onClick={() => onSort(option.sort)}
        className={cn('uppercase cursor-pointer hover:text-foreground', active && 'text-foreground')}
      >
        {label}
        {/* aria-sort already announces the direction; in the name the arrow is only noise. */}
        {active && (
          <span aria-hidden="true" className="ml-1">
            ↓
          </span>
        )}
      </button>
    </th>
  )
}

const OPTION_CLASS = 'cursor-pointer rounded-md px-3 py-1.5 text-left text-xs transition-colors'
const OPTION_SELECTED_CLASS = 'bg-muted font-medium text-foreground'
const OPTION_IDLE_CLASS = 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'

// The sort in the filter bar, where it stays on screen when the table's header has scrolled away
// (the header only sticks at xl). Dashed on the default sort like the bar's other optional chips,
// tinted once changed.
export const SortChip = ({ sort, onSort }: SortProps) => {
  const [open, setOpen] = useState(false)
  const current = PROFILE_SORTS.find(o => o.sort === sort) ?? PROFILE_SORTS[0]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Sort by ${current.label}`}
        className={cn(chipTriggerClass, sort === DEFAULT_PROFILE_SORT ? chipIdleClass : chipActiveClass)}
      >
        <ArrowDownWideNarrow className="size-3" aria-hidden="true" />
        {current.label}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        <div role="group" aria-label="Sort profiles by" className="flex flex-col gap-0.5">
          {PROFILE_SORTS.map(option => (
            <button
              key={option.param}
              type="button"
              aria-pressed={option.sort === sort}
              onClick={() => {
                onSort(option.sort)
                setOpen(false)
              }}
              className={cn(OPTION_CLASS, option.sort === sort ? OPTION_SELECTED_CLASS : OPTION_IDLE_CLASS)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
