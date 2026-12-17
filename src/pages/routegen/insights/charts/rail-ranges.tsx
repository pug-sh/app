import { memo } from 'react'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TwemojiImg, TwemojiText } from '@/components/twemoji-img'
import { noteEmoji } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { type RangeSpan, useNoteNumbers } from './chart-notes'
import { AXIS_LABEL_PX_PER_CHAR } from './helpers'
import { useCategoryColor } from './note-chip'
import { NoteHoverCard } from './note-hover-card'
import { MAX_LANES } from './note-ranges'
import { noteTitle } from './note-text'
import { CHIP_ICON, CHIP_SIZE, chipWidth, LANE_HEIGHT, PILL_HEIGHT, type RailChip, stackOrder } from './rail-layout'

// What a chart's rail draws of its ranges besides their chips. A screen reader and the keyboard have the chips, so only
// the pill, whose ranges have none, is for them too.

// The narrowest bar, for a range that starts where the plot ends.
const MIN_BAR_WIDTH = 4

// Where a range that is still going has come to, at the end of its mark in the rail, in its color. It pulses when it
// comes, and then rests: motion that never ends keeps pulling at the eye.
export const LiveDot = ({ color, className }: { color?: string; className: string }) => (
  <span
    aria-hidden
    data-note-live
    className={cn('pointer-events-none absolute size-1.5 text-muted-foreground', className)}
    style={{ color }}
  >
    <span className="absolute size-full animate-ping rounded-full bg-current opacity-60 [animation-iteration-count:3] motion-reduce:hidden" />
    <span className="absolute size-full rounded-full bg-current ring-1 ring-background" />
  </span>
)

// A range's bar, in its lane under the chips. Those that share the last lane may cover each other, so they have no
// color of their own there. Its handlers are the rail's, as a chip's are.
export const RailBar = memo(function RailBar({
  span: { note, left, right, lane, startedBefore, continues, live },
  plotWidth,
  muted,
  dim,
  timeZone,
  onCardChange,
}: {
  span: RangeSpan
  plotWidth: number
  muted: boolean
  dim: boolean
  timeZone: string
  onCardChange: (key: string, open: boolean, close: () => void) => void
}) {
  const ownColor = useCategoryColor(note.category)
  const color = lane < MAX_LANES ? ownColor : undefined
  const opacity = muted ? 0.6 : undefined
  return (
    <NoteHoverCard
      notes={[note]}
      timeZone={timeZone}
      followsPointer
      onOpenChange={(open, close) => onCardChange(note.id, open, close)}
    >
      <div
        aria-hidden
        data-note-bar={note.id}
        className={cn(
          'absolute cursor-pointer bg-muted-foreground bg-clip-content py-px duration-120 motion-safe:animate-in motion-safe:transition-opacity motion-safe:fade-in',
          // Flat where the window cuts it.
          !startedBefore && 'rounded-l-full',
          !continues && 'rounded-r-full',
        )}
        style={{
          left: Math.min(left, plotWidth - MIN_BAR_WIDTH),
          top: CHIP_SIZE + lane * LANE_HEIGHT,
          width: Math.max(right - left, MIN_BAR_WIDTH),
          height: LANE_HEIGHT,
          backgroundColor: color,
          opacity: dim ? 0.35 : opacity,
        }}
      >
        {live ? <LiveDot color={color} className="top-0 -right-0.75" /> : null}
      </div>
    </NoteHoverCard>
  )
})

// How many ranges share the last lane, beside it.
export function SharedLane({ spans }: { spans: RangeSpan[] }) {
  const shared = spans.filter(({ lane }) => lane === MAX_LANES).length
  return shared > 0 ? (
    <span
      aria-hidden
      className="pointer-events-none absolute right-full mr-1.5 flex items-center text-xs text-muted-foreground tabular-nums"
      style={{ top: CHIP_SIZE + MAX_LANES * LANE_HEIGHT, height: LANE_HEIGHT }}
    >
      +{shared}
    </span>
  ) : null
}

const TAB_CLASS = 'pointer-events-none absolute flex items-center text-xs whitespace-nowrap text-muted-foreground'
const TAB_GAP = 4
const tabWidth = (text: string) => text.length * AXIS_LABEL_PX_PER_CHAR

// What the window cuts off its ranges, in the row of their chips: the day the first one started, beside its chip, and
// at the other end that one goes on. Left out where a chip has the place: its card gives both ends.
export function EdgeTabs({
  chips,
  continues,
  plotWidth,
  top,
}: {
  chips: (RailChip & { started?: string })[]
  continues: boolean
  plotWidth: number
  top: number
}) {
  const [first, second] = chips
  const started = first?.started
  const ends = chips.map(({ left, notes }) => left + chipWidth(notes.length) + TAB_GAP)
  const startedFits = started && ends[0] + tabWidth(started) <= (second?.left ?? plotWidth)
  const taken = Math.max(0, ...ends, startedFits ? ends[0] + tabWidth(started) : 0)
  const row = { top, height: CHIP_SIZE }
  return (
    <>
      {startedFits ? (
        <span aria-hidden className={TAB_CLASS} style={{ ...row, left: ends[0] }}>
          {started}
        </span>
      ) : null}
      {continues && taken + tabWidth('continues') <= plotWidth ? (
        <span aria-hidden className={cn(TAB_CLASS, 'right-0')} style={row}>
          continues
        </span>
      ) : null}
    </>
  )
}

// The narrowest plot, in px, whose pill has its words: on a narrower one they would leave the title no room.
const MIN_WORDED_PLOT = 200

// The ranges that cover all of the window, over the plot: a tint on all of it would only recolor the chart.
export function WindowPill({
  notes,
  muted,
  left,
  maxWidth,
  timeZone,
  pending,
  onPointerEnter,
  onOpen,
}: {
  notes: Annotation[]
  muted: ReadonlySet<string>
  left: number
  maxWidth: number
  timeZone: string
  pending: Annotation[]
  onPointerEnter: () => void
  onOpen: (notes: Annotation[], from: HTMLElement) => void
}) {
  const stack = notes.toSorted(stackOrder(muted))
  const [note] = stack
  // With the first from another chart, they all are.
  const allMuted = muted.has(note.id)
  const color = useCategoryColor(note.category, allMuted)
  const alone = stack.length === 1
  const several = `${stack.length} notes`
  const numbersOf = useNoteNumbers()
  return (
    <NoteHoverCard notes={stack} timeZone={timeZone} side="top">
      <button
        type="button"
        aria-haspopup="dialog"
        // Its parts would be read out as two.
        aria-label={`${alone ? noteTitle(note.text) : several}: all of this window`}
        aria-disabled={stack.every(each => pending.includes(each)) || undefined}
        className={cn(
          'absolute flex cursor-pointer items-center rounded-full border bg-background pr-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-disabled:cursor-default dark:border-foreground/15',
          alone ? 'pl-1' : 'pl-2.5',
          alone && note.origin === Origin.BURST && 'border-dashed',
          allMuted && 'text-muted-foreground',
        )}
        style={{ left, top: 0, maxWidth, height: PILL_HEIGHT, borderColor: alone ? color : undefined }}
        data-note-number={numbersOf(stack)}
        onPointerEnter={onPointerEnter}
        onClick={e => onOpen(stack, e.currentTarget)}
      >
        {alone ? (
          <TwemojiImg emoji={noteEmoji(note)} size={CHIP_ICON} className={cn('mr-1', allMuted && 'opacity-60')} />
        ) : null}
        <span className="truncate">{alone ? <TwemojiText>{noteTitle(note.text)}</TwemojiText> : several}</span>
        {maxWidth >= MIN_WORDED_PLOT ? <span className="shrink-0">: all of this window</span> : null}
      </button>
    </NoteHoverCard>
  )
}
