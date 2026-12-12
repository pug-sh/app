import { X } from 'lucide-react'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { propertyValueLabel } from '@/lib/property-values'
import { filterChips, filterPropertyLabel } from './traffic-filters'

// Active cross-filters, shown as removable chips (one per selected value, so a multi-value IN filter
// expands to several). Clicking a chip clears that value; "Clear all" resets the view. Renders
// nothing when unfiltered.
//
// Sticks to the top of the page for as long as its parent is on screen, so a caller gives it a parent
// that holds exactly the panels its filters narrow. z-30 keeps it over the ranked lists' own sticky
// headers (z-20) as they scroll under it. The -mt-3 takes back the top padding, so unstuck the chips
// sit where a bare row would.
export const TrafficFilterBar = ({
  filters,
  onRemove,
  onClear,
}: {
  filters: readonly ActiveFilter[]
  onRemove: (property: string, value: string) => void
  onClear: () => void
}) => {
  if (filters.length === 0) return null

  return (
    <div className="sticky top-0 z-30 -mx-page-gutter -mt-3 flex flex-wrap items-center gap-2 border-b border-border/50 bg-background px-page-gutter py-3 print:static">
      <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Filters</span>
      {filterChips(filters).map(({ property, value }) => (
        <button
          key={`${property}:${value}`}
          type="button"
          onClick={() => onRemove(property, value)}
          className="group inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 py-1 pr-2 pl-2.5 text-xs transition-colors hover:bg-muted"
          title="Remove filter"
        >
          <span className="text-muted-foreground">{filterPropertyLabel(property)}</span>
          <span className="max-w-[12rem] truncate font-medium">{propertyValueLabel(property, value)}</span>
          <X className="size-3 text-muted-foreground group-hover:text-foreground" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClear}
        className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Clear all
      </button>
    </div>
  )
}
