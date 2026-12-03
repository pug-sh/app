import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import type { propertiesCard } from './row-card-sections'

type Card = ReturnType<typeof propertiesCard>

// These cards are bigger than the row's one-line Location and Platform cards, so they wait for the cursor
// to settle: moving down the table shouldn't open one on every row it crosses.
export const ROW_CARD_DELAY_MS = 300

// The Profiles page's properties card (profiles/_properties-tooltip.tsx), with a heading per section. Pair
// with contentClassName={tooltipPanelContent} on the DetailTooltip so this panel owns its padding.
export const RowCard = ({ card, onExpand }: { card: Card; onExpand: () => void }) => (
  // The card is portaled, but React still bubbles its clicks to the row, which would open or close it.
  <div className="min-w-[9rem] max-w-[18rem] px-3 py-2" onClick={e => e.stopPropagation()}>
    {card.sections.map(({ title, rows }, i) => (
      <Fragment key={title}>
        <div className={cn('text-xs font-medium text-muted-foreground uppercase tracking-wider', i > 0 && 'mt-3')}>
          {title}
        </div>
        <div className="-mx-3 my-2 h-px bg-border/60" />
        <div className="flex flex-col gap-1.5">
          {rows.map(([key, value]) => (
            <div key={key} className="flex items-baseline justify-between gap-4 text-xs">
              <span className="max-w-[50%] shrink-0 truncate text-muted-foreground">{key}</span>
              <span className="min-w-0 truncate text-right font-medium text-foreground">{value}</span>
            </div>
          ))}
        </div>
      </Fragment>
    ))}
    {card.hidden > 0 && (
      <button type="button" onClick={onExpand} className="mt-1.5 text-xs text-link underline-offset-4 hover:underline">
        +{card.hidden} more
      </button>
    )}
  </div>
)
