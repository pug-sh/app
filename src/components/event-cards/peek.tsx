import { plural, t } from '@lingui/core/macro'
import { Info } from 'lucide-react'
import { Fragment } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { tooltipPanelContent } from '@/components/detail-tooltip'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { getSeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { Hero } from './hero-views'
import { type Card, originCard, propertiesCard } from './sections'

// The cards open only from the icon at the end of the row, once the cursor rests on it. Opened from the badge and the
// Properties cell they came up on nearly every row the cursor crossed, which is too much for a table people scan.
const PEEK_DELAY_MS = 500

// Names another kind of property, as the opened row's headings do: Custom after an event's own fields.
const SectionTitle = ({ title, first }: { title: string; first: boolean }) => (
  <div className={cn('col-span-2 flex items-center gap-2', !first && 'mt-1.5')}>
    <span className="font-medium text-muted-foreground uppercase tracking-wider">{title}</span>
    <div className="h-px flex-1 bg-border/60" />
  </div>
)

// What a card leaves out. It opens the row where there is one to open; a Live journey line has none, and a button
// there would do nothing.
const Remainder = ({ hidden, onExpand }: { hidden: number; onExpand?: () => void }) => {
  const more = plural(hidden, { other: '+# more' })
  if (!onExpand) return <p className="mt-2.5 text-xs text-muted-foreground">{more}</p>
  return (
    <button type="button" onClick={onExpand} className="mt-2.5 text-xs text-link underline-offset-4 hover:underline">
      {more}
    </button>
  )
}

// One of an event row's cards: a hero when the event has one, then key/value rows in one grid, so values line up
// across sections. `accent` is the event's own colour, the badge's, which the heroes draw in. `labelled` says the keys
// are Pug's labels, not the customer's own property names.
export const RowCard = ({
  card,
  onExpand,
  accent = 'var(--link)',
  labelled,
}: {
  card: Card
  onExpand?: () => void
  accent?: string
  labelled?: boolean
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
                <span translate={labelled ? undefined : 'no'} className="max-w-[9rem] truncate text-muted-foreground">
                  {key}
                </span>
                <span translate="no" className="truncate text-foreground">
                  {value}
                </span>
              </Fragment>
            ))}
          </Fragment>
        ))}
      </div>
    )}
    {card.hidden > 0 && <Remainder hidden={card.hidden} onExpand={onExpand} />}
  </div>
)

const hasContent = (card: Card) => Boolean(card.hero) || card.sections.length > 0

// The icon at the end of an event row, shown while the row is hovered. It opens the row's two cards side by side,
// the event's own properties and then where it came from, to its left: over the row's own end, not the rows below.
export const RowPeek = ({
  origin,
  properties,
  accent,
  onExpand,
}: {
  origin: Card
  properties: Card
  accent: string
  onExpand?: () => void
}) => {
  // A page view's own hero is the page it came from, so beside it the origin card keeps only its rows.
  const from = properties.hero?.type === 'page' ? { ...origin, hero: undefined } : origin
  const showProperties = hasContent(properties)
  const showFrom = hasContent(from)
  if (!showProperties && !showFrom) return null

  return (
    <Tooltip>
      <TooltipTrigger
        delay={PEEK_DELAY_MS}
        render={
          <button
            type="button"
            aria-label={t`Event details`}
            // The row opens on click; the icon only shows its cards.
            onClick={e => e.stopPropagation()}
            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100"
          />
        }
      >
        <Info className="size-3.5" />
      </TooltipTrigger>
      {/* The cards portal out of <main> and its no-capture marker, and show customer data, so they carry their own:
          otherwise a click on a value in them sends that value's text to our click capture. */}
      <TooltipContent
        side="left"
        align="center"
        sideOffset={6}
        className={cn(tooltipPanelContent, 'max-w-none')}
        data-pug-no-capture
      >
        <div className="flex items-stretch divide-x divide-border/60">
          {showProperties && <RowCard card={properties} onExpand={onExpand} accent={accent} />}
          {showFrom && <RowCard card={from} onExpand={onExpand} labelled />}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

// An event's icon and both of its cards, built from the event, for any list that shows events. `onExpand` opens the
// event's row; a list whose rows don't open leaves it out.
export const EventPeek = ({ event, onExpand }: { event: ActivityEvent; onExpand?: () => void }) => (
  <RowPeek
    origin={originCard(event.kind, event.autoProperties)}
    properties={propertiesCard(event.kind, event.customProperties, event.autoProperties)}
    accent={getSeriesColor(event.kind).dot}
    onExpand={onExpand}
  />
)
