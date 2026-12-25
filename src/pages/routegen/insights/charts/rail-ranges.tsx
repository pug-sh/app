import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type CSSProperties, memo } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { isPugOrigin } from '@/lib/note-origin'
import { cn } from '@/lib/utils'
import { TitleText } from './annotation-note'
import { type RangeSpan, useNoteNumbers } from './chart-notes'
import { AXIS_LABEL_PX_PER_CHAR } from './helpers'
import { NoteIcon, useCategoryColor } from './note-chip'
import { NoteHoverCard } from './note-hover-card'
import { MAX_LANES } from './note-ranges'
import { countNotes, noteTitle, translateOf } from './note-text'
import {
  CHIP_ICON,
  chipWidth,
  LANE_HEIGHT,
  LANE_TOP,
  MARKER_ROW,
  MARKER_SIZE,
  MARKER_Y,
  PILL_HEIGHT,
  type RailChip,
  stackOrder,
} from './rail-layout'

// What a chart draws of its ranges besides their markers. A screen reader and the keyboard have the markers, so only
// the pill, whose ranges have none, is for them too.

// The narrowest bar, for a range that starts where the plot ends.
const MIN_BAR_WIDTH = 4

// Says that a range is still going, in its color: at the end of its bar, or on its marker when it is too short for one.
// It pulses when it comes, and then rests: motion that never ends keeps pulling at the eye.
export const LiveDot = ({ className, style }: { className: string; style: CSSProperties }) => (
  <span
    aria-hidden
    data-note-live
    className={cn('pointer-events-none absolute size-1.5 text-muted-foreground', className)}
    style={style}
  >
    <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-60 [animation-iteration-count:3] motion-reduce:hidden" />
    <span className="absolute inset-0 rounded-full bg-current ring-1 ring-background" />
  </span>
)

// A range's bar, in its lane in the rail under the plot. Those that share the last lane may cover each other, so they
// have no color of their own there. Its handlers are the rail's.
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
          top: LANE_TOP + lane * LANE_HEIGHT,
          width: Math.max(right - left, MIN_BAR_WIDTH),
          height: LANE_HEIGHT,
          backgroundColor: color,
          opacity: dim ? 0.35 : opacity,
        }}
      >
        {live ? <LiveDot className="top-0 -right-0.75" style={{ color }} /> : null}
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
      style={{ top: LANE_TOP + MAX_LANES * LANE_HEIGHT, height: LANE_HEIGHT }}
    >
      +{shared}
    </span>
  ) : null
}

// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const TAB_CLASS = 'pointer-events-none absolute flex items-center text-xs whitespace-nowrap text-muted-foreground'
const TAB_GAP = 4
const TAB_HEIGHT = 16
// Over the line of a range's frame, which runs along the middle of the markers.
const TAB_TOP = MARKER_ROW + MARKER_Y - TAB_HEIGHT - 2
const tabWidth = (text: string) => text.length * AXIS_LABEL_PX_PER_CHAR

// What the window cuts off its ranges, in the row of their markers: the day the first one started, beside its marker,
// and at the other end that one goes on. Left out where a marker has the place: its card gives both ends. plus is where
// the "+" that rests in the row starts.
export function EdgeTabs({
  chips,
  continues,
  plotWidth,
  plus,
}: {
  chips: (RailChip & { started?: string })[]
  continues: boolean
  plotWidth: number
  plus?: number
}) {
  const [first, second] = chips
  const started = first?.started
  const ends = chips.map(({ left, notes }) => left + chipWidth(notes.length) + TAB_GAP)
  const startedFits = started && ends[0] + tabWidth(started) <= (second?.left ?? plotWidth)
  const taken = Math.max(0, ...ends, startedFits ? ends[0] + tabWidth(started) : 0)
  const onward = t`continues`
  const goesOn = tabWidth(onward)
  // At the plot's end, or before the "+" where too little room is left after that.
  const end = plus !== undefined && plus + MARKER_SIZE + goesOn > plotWidth ? plus : plotWidth
  const row = { top: TAB_TOP, height: TAB_HEIGHT }
  return (
    <>
      {startedFits ? (
        <span aria-hidden className={TAB_CLASS} style={{ ...row, left: ends[0] }}>
          {started}
        </span>
      ) : null}
      {continues && taken + goesOn <= end ? (
        <span aria-hidden className={TAB_CLASS} style={{ ...row, right: plotWidth - end }}>
          {onward}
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
  const what = alone ? noteTitle(note) : countNotes(stack.length)
  const numbersOf = useNoteNumbers()
  return (
    <NoteHoverCard notes={stack} timeZone={timeZone} side="top">
      <button
        type="button"
        aria-haspopup="dialog"
        // Its parts would be read out as two.
        aria-label={t`${what}: all of this window`}
        aria-disabled={stack.every(each => pending.includes(each)) || undefined}
        className={cn(
          'absolute flex cursor-pointer items-center rounded-full border bg-background pr-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-disabled:cursor-default dark:border-foreground/15',
          alone ? 'pl-1' : 'pl-2.5',
          alone && isPugOrigin(note.origin) && 'border-dashed',
          allMuted && 'text-muted-foreground',
        )}
        style={{ left, top: 0, maxWidth, height: PILL_HEIGHT, borderColor: alone ? color : undefined }}
        data-note-number={numbersOf(stack)}
        onPointerEnter={onPointerEnter}
        onClick={e => onOpen(stack, e.currentTarget)}
      >
        {alone ? <NoteIcon note={note} size={CHIP_ICON} className={cn('mr-1', allMuted && 'opacity-60')} /> : null}
        <span translate={alone ? translateOf(note) : undefined} className="truncate">
          {alone ? <TitleText note={note} /> : what}
        </span>
        {maxWidth >= MIN_WORDED_PLOT ? (
          <span className="shrink-0">
            <Trans>: all of this window</Trans>
          </span>
        ) : null}
      </button>
    </NoteHoverCard>
  )
}
