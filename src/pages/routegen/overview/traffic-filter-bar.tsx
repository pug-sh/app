import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useCallback } from 'react'
import type { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { propertyValueLabel } from '@/lib/property-values'
import { cn } from '@/lib/utils'
import { filterChips, filterPropertyLabel } from './traffic-filters'

// Marks the bar data-stuck while it's stuck, which draws the line under it. It sticks a pixel above the
// top (-top-px), so stuck, it isn't wholly on screen. The observer reports each time the bar stops or
// starts being wholly on screen, and the bar is stuck when what's cut off is its top edge.
const watchStuck = (bar: HTMLDivElement) => {
  const observer = new IntersectionObserver(
    entries => {
      const entry = entries.at(-1)
      if (entry) bar.toggleAttribute('data-stuck', entry.intersectionRect.top > entry.boundingClientRect.top)
    },
    { threshold: 1 },
  )
  observer.observe(bar)
  return () => observer.disconnect()
}

// Active cross-filters, shown as removable chips (one per selected value, so a multi-value IN filter
// expands to several). Clicking a chip clears that value; "Clear all" resets the view. Renders
// nothing when unfiltered.
//
// Sticks to the top of the page for as long as its parent is on screen, so a caller gives it a parent
// that holds exactly the panels its filters narrow. One that takes over half of the screen scrolls away
// instead (useStickyBar). z-30 keeps it over the ranked lists' own sticky headers (z-20) as they scroll
// under it. The negative margins take back its padding and line, so unstuck the chips sit where a bare
// row would, and the line shows only while it's stuck. The bottom padding is 2px less than the top, so
// the row's box ends a few pixels above the panel under it, clear of a focused tile's ring. Stuck, its
// top pixel is off screen, so the chips sit 11px from either edge.
export const TrafficFilterBar = ({
  filters,
  onRemove,
  onClear,
}: {
  filters: readonly ActiveFilter[]
  onRemove: (property: string, value: string, source: PropertySource) => void
  onClear: () => void
}) => {
  const { watch, sticks } = useStickyBar()
  const watchBar = useCallback(
    (bar: HTMLDivElement) => {
      const stop = [watch(bar), watchStuck(bar)]
      return () => stop.forEach(end => end())
    },
    [watch],
  )

  if (filters.length === 0) return null

  return (
    <div
      ref={watchBar}
      className={cn(
        'sticky -top-px z-30 -mx-page-gutter -mt-3 -mb-[calc(--spacing(2.5)+1px)] flex flex-wrap items-center gap-2 border-b border-transparent bg-background px-page-gutter pt-3 pb-2.5 data-stuck:border-border/50 print:static',
        !sticks && 'static data-stuck:border-transparent',
      )}
    >
      <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <Trans>Filters</Trans>
      </span>
      {filterChips(filters).map(({ property, source, value }) => (
        <button
          key={`${source}:${property}:${value}`}
          type="button"
          onClick={() => onRemove(property, value, source)}
          className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 py-1 pr-2 pl-2.5 text-xs transition-colors hover:bg-muted"
          title={t`Remove filter`}
        >
          <span className="shrink-0 text-muted-foreground">{filterPropertyLabel(property, source)}</span>
          <span translate="no" className="max-w-[12rem] truncate font-medium">
            {propertyValueLabel(property, value)}
          </span>
          <X className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClear}
        className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        <Trans>Clear all</Trans>
      </button>
    </div>
  )
}
