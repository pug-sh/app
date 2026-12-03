import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import { Hero } from './row-card-hero-views'
import type { Card } from './row-card-sections'

// These cards are bigger than the row's one-line Location and Platform cards, so they wait for the cursor
// to settle: moving down the table shouldn't open one on every row it crosses.
export const ROW_CARD_DELAY_MS = 300

// Names another kind of property, as the opened row's headings do: Custom after an event's own fields.
const SectionTitle = ({ title, first }: { title: string; first: boolean }) => (
  <div className={cn('col-span-2 flex items-center gap-2', !first && 'mt-1.5')}>
    <span className="font-medium text-muted-foreground uppercase tracking-wider">{title}</span>
    <div className="h-px flex-1 bg-border/60" />
  </div>
)

// The Events table's hover card: a hero when the event has one, then key/value rows in one grid, so values line up
// across sections. `accent` is the event's own colour, the badge's, which the heroes draw in. Pair with
// contentClassName={tooltipPanelContent} on the DetailTooltip so this panel owns its padding.
export const RowCard = ({
  card,
  onExpand,
  accent = 'var(--link)',
}: {
  card: Card
  onExpand: () => void
  accent?: string
}) => (
  // The card is portaled, but React still bubbles its clicks to the row, which would open or close it.
  <div className="min-w-[10rem] max-w-[18rem] p-3" onClick={e => e.stopPropagation()}>
    {card.hero && <Hero hero={card.hero} accent={accent} />}
    {card.hero && card.sections.length > 0 && <div className="-mx-3 my-3 h-px bg-border/60" />}
    {card.sections.length > 0 && (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
        {card.sections.map(({ title, rows }, i) => (
          <Fragment key={title ?? i}>
            {title ? <SectionTitle title={title} first={i === 0} /> : i > 0 && <div className="col-span-2 h-1" />}
            {rows.map(([key, value]) => (
              <Fragment key={key}>
                <span className="max-w-[9rem] truncate text-muted-foreground">{key}</span>
                <span className="truncate text-foreground">{value}</span>
              </Fragment>
            ))}
          </Fragment>
        ))}
      </div>
    )}
    {card.hidden > 0 && (
      <button type="button" onClick={onExpand} className="mt-2.5 text-xs text-link underline-offset-4 hover:underline">
        +{card.hidden} more
      </button>
    )}
  </div>
)
