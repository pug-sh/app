import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { Plus } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import {
  type CSSProperties,
  type MouseEvent,
  memo,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { isChartInteractionPhase } from '@/components/charts/chart-phase'
import { type ChartMarker, MarkerGroup } from '@/components/charts/markers/marker-group'
import { emptyNote } from '@/data/annotations.atoms'
import { cn } from '@/lib/utils'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import {
  type RangeSpan,
  useHoveredNote,
  useHoveredRange,
  useNoteNumbers,
  usePlacedNotes,
  useRangeSpans,
} from './chart-notes'
import { ISOLATED, keepFromDocument, leavePlot } from './chart-pointer'
import { type DateLabelFormatters, useDateLabels } from './date-labels'
import { fmtDay } from './helpers'
import { NoteChip, useCategoryColor } from './note-chip'
import { NoteHoverCard } from './note-hover-card'
import { noteShape } from './note-ranges'
import { countNotes, formatNoteWhen, noteTitle } from './note-text'
import { openNotesAtom } from './notes-drawer-state'
import {
  CHIP_ICON,
  chipWidth,
  layoutRail,
  MARKER_ROW,
  MARKER_SIZE,
  MARKER_Y,
  markerEnd,
  type RailChip,
  STACK_SHOWN,
} from './rail-layout'
import { EdgeTabs, LiveDot, RailBar, SharedLane, WindowPill } from './rail-ranges'

// What a chart says in place of its notes when its window holds more than a read takes.
export const overflowText = () => t`Showing only the earliest notes: pick a shorter range for later ones`

const addLabel = (bucket: string) => t`Add a note, ${bucket}`

// Where a marker's button starts in the row over the plot, and how far under it a "+" goes that it would cover.
const MARKER_TOP = MARKER_ROW + MARKER_Y - MARKER_SIZE / 2
const ADD_DROP = 4

// bklit brings its markers in a tenth of a second apart, which over a long row would take seconds.
const STAGGER_S = 0.1
const MAX_STAGGER = 10
const staggerOf = (i: number, settled: boolean) => (settled ? 0 : Math.min(i, MAX_STAGGER) * STAGGER_S)
// Long enough for a marker's spring to settle.
const SETTLE_S = 0.6

// How long the card a marker opened stays once the pointer leaves the marker, to cross the gap to the card.
export const CARD_GRACE_MS = 100

// MarkerGroup sets its count in 11 px at weight 600, under the type floor and off the weight ladder: CSS beats the
// attributes it sets them with. Its circle reads these.
const COUNT_CLASS = '[&_text]:text-xs [&_text]:font-medium'
// MarkerGroup shadows its circles: a black disc 2px under each, and a box-shadow, whose hover one is inline.
const FLAT_CLASS = '[&_circle[fill=black]]:hidden [&_.rounded-full]:shadow-none!'
const COUNT_STYLE = {
  '--chart-marker-badge-background': 'var(--foreground)',
  '--chart-marker-badge-foreground': 'var(--background)',
} as CSSProperties
// As faint as other charts' notes, on a marker that holds only theirs.
const MUTED_COUNT_STYLE = { '--chart-marker-badge-background': 'var(--muted-foreground)' } as CSSProperties

// Draws the notes of the nearest AnnotationsProvider on a time-series chart: bklit's markers over the plot, one at each
// place that holds notes, the bars of its ranges in a rail under it, and for a member a "+" at the hovered bucket.
// Clicking any of them opens the notes drawer. Renders nothing without a provider, or with notes turned off. clip is
// where the markers' lines down the plot can be.
export const AnnotationLayer = memo(function AnnotationLayer({ clip }: { clip?: string }) {
  const annotations = use(ChartAnnotationsContext)
  const labels = useDateLabels()
  return annotations?.prefs.on && labels ? <Rail annotations={annotations} labels={labels} clip={clip} /> : null
})

// The chart shell draws a child flagged this way after its interaction overlay and outside its
// reveal clip, as it does its own markers.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
AnnotationLayer.displayName = 'AnnotationLayer'
Object.assign(AnnotationLayer, { __isPostOverlay: true })

// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const BUTTON_CLASS = 'absolute cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
// Over its marker, which has the pointer: a chip's button is for the keyboard and a screen reader.
const CHIP_CLASS = cn(BUTTON_CLASS, 'pointer-events-none')
// An empty marker, drawn as bklit draws its own. Waits for the pointer to settle, so it doesn't flash along the row,
// and stays once a finger lifts. Until then it is see-through, not `invisible`, which would take it from the keyboard
// too.
const ADD_CLASS = cn(
  'flex items-center justify-center border-[1.5px] border-dashed border-chart-marker-border bg-chart-marker-background',
  // Under the pointer it drops the delay, not the animation, which would play again once the pointer leaves.
  'animate-in text-muted-foreground delay-150 fade-in fill-mode-backwards hover:text-foreground hover:delay-0 focus-visible:delay-0 print:hidden',
  'opacity-0 focus-visible:opacity-100 data-hovered:opacity-100 data-end:opacity-100 any-pointer-coarse:data-last:opacity-100',
  'pointer-events-none data-hovered:pointer-events-auto data-end:pointer-events-auto any-pointer-coarse:data-last:pointer-events-auto',
)

// key names it by its earliest note, so an edit to its notes, or a chip coming before it, leaves it the same element,
// and is never a bar's, which goes by its note's id. bucket is the one that note is in. The last two are a lone range's:
// whether it is still going with no bar to say so, and the day it started when that was before them all.
type Chip = RailChip & {
  key: string
  bucket: Date
  label: string
  look: MarkerLook
  live?: boolean
  started?: string
}
// The note a chip starts at, by where each of its notes is at: a range that started before the window is at its start.
const earliest = ({ notes, first }: RailChip, at: ReadonlyMap<Annotation, Date>) =>
  notes.find(note => at.get(note)?.getTime() === first.getTime()) ?? notes[0]
// How a marker shows what it holds. With ranges alone its line down the plot is solid, and with ranges of one category
// its rim has their color. line is whether it draws that line at all.
type MarkerLook = { ranges: boolean; rim: boolean; line: boolean }

// A range's frame takes the place of its marker's line. With a moment in the marker too, only a side of the frame right
// under the marker does: on a bar chart that side is at the bar's edge, and where the window cuts the range it has none.
const lookOf = ({ x, notes }: RailChip, held: RangeSpan[], startOf: (range: RangeSpan) => number): MarkerLook => {
  const isHere = (at: number) => Math.abs(at - x) < 1
  const framed = held.filter(range => range.hasBand && range.left < range.right && isHere(startOf(range)))
  if (held.length < notes.length) {
    const hasSide = framed.some(({ startedBefore, left }) => !startedBefore && isHere(left))
    return { ranges: false, rim: false, line: !hasSide }
  }
  return { ranges: true, rim: notes.every(({ category }) => category === notes[0].category), line: framed.length === 0 }
}

// The card of the chip or bar under the pointer, or of the chip with the keyboard's focus. key is the chip's, or the id
// of the bar's note.
type OpenCard = { key: string; close: () => void }

const useChips = ({ keyOf, timeZone }: ChartAnnotations, labels: DateLabelFormatters, spans: RangeSpan[]) => {
  const { xScale, innerWidth, composedBarDataKeys } = useChartStable()
  const { chips: placed, bucketAt, muted } = usePlacedNotes()
  return useMemo(() => {
    // A bar stands centred on its bucket's start, so at its own time a note from after noon would sit nearer the next
    // day's bar.
    const x = (time: Date) => xScale(composedBarDataKeys ? bucketAt(time) : time)
    const at = new Map(placed.map(each => [each.note, each.at]))
    const spanOf = new Map(spans.map(span => [span.note, span]))
    const chips: Chip[] = []
    for (const chip of layoutRail(placed, x, innerWidth, muted)) {
      const bucket = bucketAt(chip.first)
      // oxlint-disable-next-line pug/no-bare-text -- a key
      const key = `chip ${keyOf(earliest(chip, at))}`
      const held = chip.notes.flatMap(note => spanOf.get(note) ?? [])
      const look = lookOf(chip, held, ({ start }) => x(start))
      const [note, ...others] = chip.notes
      if (others.length > 0 || noteShape(note) === 'point') {
        const from = labels.tooltip(bucket)
        const to = labels.tooltip(bucketAt(chip.last))
        const what = others.length > 0 ? countNotes(chip.notes.length) : noteTitle(note)
        chips.push({
          ...chip,
          key,
          bucket,
          look,
          label: from === to ? t`${what}, ${from}` : t`${what}, ${from} to ${to}`,
        })
        continue
      }
      const range = placed.find(each => each.note === note)
      const start = range?.startedBefore && note.startTime ? timestampDate(note.startTime) : undefined
      const what = noteTitle(note)
      const when = formatNoteWhen(note, timeZone)
      const day = start && fmtDay(start, timeZone)
      chips.push({
        ...chip,
        key,
        bucket,
        look,
        label: t`${what}, ${when}`,
        live: range?.brief && range.live,
        // New versions went out from then on. They didn't start.
        started: day && (note.details.case === 'release' ? t`from ${day}` : t`started ${day}`),
      })
    }
    return chips
  }, [keyOf, labels, timeZone, xScale, innerWidth, composedBarDataKeys, placed, bucketAt, muted, spans])
}

function Rail({
  annotations,
  labels,
  clip,
}: {
  annotations: ChartAnnotations
  labels: DateLabelFormatters
  clip?: string
}) {
  const { xAccessor, xScale, margin, innerWidth, innerHeight, containerRef, chartPhase } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const { tooltipData } = useChartHover()
  const { starts, byBucket, whole, room, muted } = usePlacedNotes()
  const spans = useRangeSpans()
  const chips = useChips(annotations, labels, spans)
  const pressed = useRef<Element>(undefined)

  // Markers come in one after another as the chart first draws them, and at once after that: MarkerGroup waits as long
  // before each change of its own, its fan included. Notes that land meanwhile start the wait over.
  const ready = isChartInteractionPhase(chartPhase)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => setSettled(true), (MAX_STAGGER * STAGGER_S + SETTLE_S) * 1000)
    return () => clearTimeout(timer)
  }, [ready, chips])

  const [card, setCard] = useState<OpenCard>()
  const lit = chips.find(({ key }) => key === card?.key)
  const litSpan = spans.find(({ note }) => note.id === card?.key)
  // A chip or bar that goes takes its card with it, and nothing says that closed.
  if (card && !lit && !litSpan) setCard(undefined)
  const onCardChange = useCallback(
    (key: string, open: boolean, close: () => void) =>
      setCard(last => {
        if (open) return { key, close }
        // Another's may have opened before this one closed.
        return last?.key === key ? undefined : last
      }),
    [],
  )

  const pointedAt = litSpan?.note ?? lit?.notes.find(note => spans.some(span => span.note === note)) ?? lit?.notes[0]
  const pointedAtId = pointedAt?.id
  // Before it paints, or the crosshair would show beside the marker's own line for a frame.
  const [, setHoveredNote] = useHoveredNote()
  useLayoutEffect(() => {
    setHoveredNote(pointedAtId)
    return () => setHoveredNote(undefined)
  }, [pointedAtId, setHoveredNote])
  const hoveredRange = useHoveredRange()

  // Whether the chart's hover is at the button with the keyboard's focus. That stays there as the pointer moves over
  // the chart, whose one hover then goes with the pointer.
  const [focusHovers, setFocusHovers] = useState(false)
  useEffect(() => {
    if (!container || !focusHovers) return
    const takeOver = (e: PointerEvent) => {
      if ((e.target as Element).closest('button') === document.activeElement) return
      setFocusHovers(false)
      card?.close()
    }
    container.addEventListener('pointermove', takeOver)
    return () => container.removeEventListener('pointermove', takeOver)
  }, [container, focusHovers, card])

  // What moved the hover last: a mouse, a finger or the keyboard.
  const [input, setInput] = useState('mouse')
  const drawerOpen = useAtomValue(openNotesAtom) !== null
  useEffect(() => {
    if (!container) return
    const note = (e: PointerEvent) => setInput(e.pointerType)
    const touch = () => setInput('touch')
    container.addEventListener('pointermove', note)
    container.addEventListener('pointerdown', note)
    container.addEventListener('touchstart', touch)
    return () => {
      container.removeEventListener('pointermove', note)
      container.removeEventListener('pointerdown', note)
      container.removeEventListener('touchstart', touch)
    }
  }, [container])

  const hoveredRow = tooltipData?.point
  const hovered = hoveredRow && xAccessor(hoveredRow).getTime()
  // The bucket last hovered, or moved to with the arrow keys.
  const [last, setLast] = useState(hovered)
  if (hovered !== undefined && hovered !== last) setLast(hovered)
  // Whether notes that start in a bucket have a marker there, from which a person adds to them. One over the whole
  // window has its pill instead.
  const hasChip = (bucket: number) => byBucket.get(bucket)?.some(note => !whole.includes(note))
  // Never nowhere, or the keyboard couldn't add a chart's first note. With a mouse off the chart it rests at the
  // row's end, where it shows, so a person sees where to add one; a finger leaves it where it lifted. Not while the
  // drawer is open, which takes the "+" that opened it to give the focus back to.
  const end = starts.at(-1)?.getTime()
  const rests = hovered === undefined && input === 'mouse' && !drawerOpen
  const candidate = rests ? end : (starts.find(start => start.getTime() === last)?.getTime() ?? end)
  const addsAt = annotations.canWrite && candidate !== undefined && !hasChip(candidate) ? candidate : undefined

  // The chart reads its hover off its own plot, so a pointer on a marker or the rail is handed to it as one on the plot.
  const plotRef = useRef<SVGGElement>(null)
  const hoverPlot = useCallback(
    (clientX: number) => plotRef.current?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX })),
    [],
  )
  const hoverBucket = useCallback(
    (bucket: Date) => hoverPlot((container?.getBoundingClientRect().left ?? 0) + margin.left + xScale(bucket)),
    [hoverPlot, container, margin.left, xScale],
  )

  const open = useCallback(
    (notes: Annotation[], from: HTMLElement) => {
      const ids = notes.filter(note => !annotations.pending.includes(note)).map(({ id }) => id)
      if (ids.length === 0) return
      // The drawer covers the chart, so nothing else ends its hover, or the card of the marker clicked.
      leavePlot(plotRef.current)
      setCard(undefined)
      annotations.open(ids, from)
    },
    [annotations],
  )
  const chipOf = useCallback(
    (key?: string) => container?.querySelector<HTMLElement>(`[data-note-chip="${key}"]`) ?? null,
    [container],
  )
  // A marker opens its notes from its chip's button, which the drawer gives the focus back to.
  const openAt = useCallback(
    (notes: Annotation[], key: string) => {
      const from = chipOf(key)
      if (from) open(notes, from)
    },
    [chipOf, open],
  )
  // A card a marker opened stays while the pointer is on the marker or the card, and a moment after it leaves either.
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined)
  const keepCard = useCallback(() => clearTimeout(closing.current), [])
  useEffect(() => keepCard, [keepCard])
  const closeCard = useCallback((key: string) => {
    clearTimeout(closing.current)
    closing.current = setTimeout(() => setCard(last => (last?.key === key ? undefined : last)), CARD_GRACE_MS)
  }, [])
  const onMarkerHover = useCallback(
    (chip: Chip, on: boolean) => {
      if (!on) return closeCard(chip.key)
      keepCard()
      setCard({ key: chip.key, close: () => setCard(last => (last?.key === chip.key ? undefined : last)) })
      hoverBucket(chip.bucket)
    },
    [closeCard, keepCard, hoverBucket],
  )
  const onMarkerLeave = useCallback(() => leavePlot(plotRef.current), [])

  if (!container || !ready) return null

  // The chip or "+" an event is on.
  const hitAt = (target: EventTarget) => {
    const button = (target as Element).closest('button')
    if (!button) return undefined
    const { noteChip, noteAdd } = button.dataset
    const chip = chips.find(({ key }) => key === noteChip)
    return { button, chip, bucket: chip?.bucket ?? new Date(Number(noteAdd)) }
  }

  // The arrow keys go along the markers and, for a member, the buckets without one, since a tab stop on each of those
  // would put dozens in a chart's way.
  const focusNext = (from: HTMLElement, step: number) => {
    const empty = annotations.canWrite ? starts.filter(start => !hasChip(start.getTime())) : []
    const stops = [
      ...chips.map(({ key, x }) => ({ x, add: undefined, selector: `[data-note-chip="${key}"]` })),
      ...empty.map(start => {
        const add = start.getTime()
        return { x: xScale(start), add, selector: `[data-note-add="${add}"]` }
      }),
    ].sort((a, b) => a.x - b.x)
    const next = stops[stops.findIndex(({ selector }) => from.matches(selector)) + step]
    if (!next) return
    flushSync(() => {
      setInput('keyboard')
      leavePlot(plotRef.current)
      if (next.add !== undefined) setLast(next.add)
    })
    container.querySelector<HTMLElement>(next.selector)?.focus()
  }

  // In the row of markers, or under it where another bucket's marker has the "+"'s place.
  const placeAdd = (ms: number) => {
    const left = Math.min(xScale(new Date(ms)) - MARKER_SIZE / 2, markerEnd(innerWidth) - MARKER_SIZE)
    const covered = chips.some(
      chip => chip.left < left + MARKER_SIZE && left < chip.left + chipWidth(chip.notes.length),
    )
    return { left, top: covered ? MARKER_TOP + MARKER_SIZE + ADD_DROP : MARKER_TOP }
  }

  const active = chips.find(chip => chip.bucket.getTime() === hovered && chip.key !== card?.key)?.key

  return (
    <g
      ref={plotRef}
      clipPath={clip}
      className={cn(COUNT_CLASS, FLAT_CLASS)}
      style={COUNT_STYLE}
      onMouseMove={keepFromDocument}
      onMouseOut={keepFromDocument}
    >
      {/* The row over the plot is the plot's to the pointer, so the hover goes on along it to the markers and the "+". */}
      <rect y={-MARKER_ROW} width={innerWidth} height={MARKER_ROW} fill="transparent" />
      <MotionConfig reducedMotion="user">
        <NoteMarkers
          chips={chips}
          settled={settled}
          muted={muted}
          active={active}
          onHover={onMarkerHover}
          onLeave={onMarkerLeave}
          onOpen={openAt}
        />
      </MotionConfig>
      {createPortal(
        <div className="contents" data-chart-notes {...ISOLATED}>
          {annotations.overflow ? (
            // Over the plot's bottom left corner, where the line is least often.
            <p
              className="pointer-events-none absolute -translate-y-full rounded-sm bg-background/80 px-1 text-xs text-muted-foreground"
              style={{ left: margin.left + 4, top: margin.top + innerHeight - 4 }}
            >
              {overflowText()}
            </p>
          ) : null}
          {whole.length > 0 ? (
            <WindowPill
              notes={whole}
              muted={muted}
              left={margin.left}
              maxWidth={innerWidth}
              timeZone={annotations.timeZone}
              pending={annotations.pending}
              // It is over no bucket, and the chart doesn't hear of a pointer that leaves its plot for a portal.
              onPointerEnter={() => leavePlot(plotRef.current)}
              onOpen={open}
            />
          ) : null}
          {chips.length > 0 || annotations.canWrite ? (
            // A toolbar, so a screen reader hands it the arrow keys. It spans the row of markers, the plot and the rail
            // under it, and only the rail and the "+" take the pointer: the markers' buttons are for the keyboard.
            <div
              role="toolbar"
              aria-label={t`Notes`}
              className="pointer-events-none absolute"
              style={{
                left: margin.left,
                top: margin.top - MARKER_ROW,
                width: innerWidth,
                height: MARKER_ROW + innerHeight + room.rail,
              }}
              onPointerMove={e => {
                // React bubbles the moves on the open card here too, though it is drawn at the end of the page. On the
                // way there the pointer may have crossed another bucket.
                if (!e.currentTarget.contains(e.target as Node)) {
                  if (lit) hoverBucket(lit.bucket)
                  return
                }
                const hit = hitAt(e.target)
                // A press keeps its bucket: a move to the next one would take the "+" from under the click.
                if (hit && e.buttons !== 0) return
                if (hit?.chip) hoverBucket(hit.bucket)
                else hoverPlot(e.clientX)
              }}
              onPointerLeave={e => {
                // A mouse goes on to the plot, or out of the chart, which ends the hover. A finger just lifts.
                if (e.pointerType === 'touch') leavePlot(plotRef.current)
              }}
              // From the open card too, which React bubbles here.
              onMouseOver={e => {
                if (!e.currentTarget.contains(e.target as Node)) keepCard()
              }}
              onMouseOut={e => {
                const to = e.relatedTarget as Element | null
                if (lit && !e.currentTarget.contains(e.target as Node) && !to?.closest('[data-note-card]')) {
                  closeCard(lit.key)
                }
              }}
              onPointerDown={e => {
                const hit = hitAt(e.target)
                pressed.current = hit?.button ?? (e.target as Element)
                // The chart draws its hover a frame late, so the last move could still take the "+" away. A
                // finger makes no such moves, and one that slides off sends no click to end the hover.
                if (hit && e.pointerType !== 'touch') hoverBucket(hit.bucket)
              }}
              onClick={e => {
                const hit = hitAt(e.target)
                const target = hit?.button ?? (e.target as HTMLElement)
                const wasPressed = pressed.current === target
                pressed.current = undefined
                // A tap on the chart draws a "+" under the finger, and the tap's own click lands on it. One from
                // the keyboard or a screen reader has no press, and no pointer either.
                if ((e.nativeEvent as PointerEvent).pointerType && !wasPressed) return
                if (hit?.chip) open(hit.chip.notes, hit.button)
                else if (hit) {
                  leavePlot(plotRef.current)
                  annotations.compose(emptyNote(hit.bucket), hit.button)
                } else {
                  const span = spans.find(({ note }) => note.id === target.dataset.noteBar)
                  const chip = span && chips.find(({ notes }) => notes.includes(span.note))
                  if (chip) open([span.note], chipOf(chip.key) ?? target)
                }
              }}
              onFocus={e => {
                const hit = hitAt(e.target)
                if (!hit || !e.target.matches(':focus-visible')) return
                setInput('keyboard')
                setFocusHovers(true)
                hoverBucket(hit.bucket)
              }}
              onBlur={() => {
                if (!focusHovers) return
                setFocusHovers(false)
                leavePlot(plotRef.current)
              }}
              onKeyDown={e => {
                const hit = hitAt(e.target)
                const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                if (!hit || step === 0) return
                e.preventDefault()
                focusNext(hit.button, step)
              }}
            >
              <div
                className="pointer-events-auto absolute inset-x-0"
                style={{ top: MARKER_ROW + innerHeight, height: room.rail }}
              >
                {spans.map(span => (
                  <RailBar
                    key={span.note.id}
                    span={span}
                    plotWidth={innerWidth}
                    muted={muted.has(span.note.id)}
                    dim={hoveredRange !== undefined && span.note.id !== hoveredRange}
                    timeZone={annotations.timeZone}
                    onCardChange={onCardChange}
                  />
                ))}
                <SharedLane spans={spans} />
              </div>
              <EdgeTabs
                chips={chips}
                continues={spans.some(({ continues }) => continues)}
                plotWidth={innerWidth}
                plus={annotations.canWrite && end !== undefined && !hasChip(end) ? placeAdd(end).left : undefined}
              />
              <RailChips
                chips={chips}
                settled={settled}
                cardKey={card?.key}
                muted={muted}
                onCardChange={onCardChange}
                pending={annotations.pending}
                timeZone={annotations.timeZone}
              />
              {addsAt === undefined ? null : (
                <button
                  key={addsAt}
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={addLabel(labels.tooltip(new Date(addsAt)))}
                  className={cn(BUTTON_CLASS, ADD_CLASS)}
                  style={{ ...placeAdd(addsAt), width: MARKER_SIZE, height: MARKER_SIZE }}
                  data-note-add={addsAt}
                  data-hovered={addsAt === hovered || undefined}
                  data-last={addsAt === last || undefined}
                  data-end={(rests && addsAt === end) || undefined}
                >
                  <Plus aria-hidden size={CHIP_ICON} />
                </button>
              )}
            </div>
          ) : null}
        </div>,
        container,
      )}
    </g>
  )
}

interface MarkerProps {
  muted: ReadonlySet<string>
  onHover: (chip: Chip, on: boolean) => void
  onOpen: (notes: Annotation[], key: string) => void
}

// bklit's markers, one at each place that holds notes. A pointer move along the chart draws none of them again but
// for the one whose bucket it comes to or leaves.
const NoteMarkers = memo(function NoteMarkers({
  chips,
  settled,
  active,
  onHover,
  onLeave,
  ...props
}: MarkerProps & { chips: Chip[]; settled: boolean; active?: string; onLeave: () => void }) {
  const { margin, innerHeight, containerRef } = useChartStable()

  // A marker fans its notes out over the top of the chart, which a tile would cut off, so it fans them out in a layer
  // of the page's own, put over the chart while a marker has the pointer.
  const [fanLayer, setFanLayer] = useState<HTMLDivElement | null>(null)
  const fanRef = useMemo(() => ({ current: fanLayer }), [fanLayer])
  const placeLayer = useCallback(() => {
    const chart = containerRef.current?.getBoundingClientRect()
    if (!fanLayer || !chart) return
    const { left, top, width, height } = chart
    Object.assign(fanLayer.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
  }, [fanLayer, containerRef])
  const unfollow = useRef<() => void>(undefined)
  const hover = useCallback(
    (chip: Chip, on: boolean) => {
      unfollow.current?.()
      unfollow.current = undefined
      if (on) {
        placeLayer()
        window.addEventListener('scroll', placeLayer, { capture: true, passive: true })
        window.addEventListener('resize', placeLayer)
        unfollow.current = () => {
          window.removeEventListener('scroll', placeLayer, { capture: true })
          window.removeEventListener('resize', placeLayer)
        }
      }
      onHover(chip, on)
    },
    [placeLayer, onHover],
  )
  useEffect(() => () => unfollow.current?.(), [])
  // MarkerGroup keeps the pointer's leaving from the chart, which would go on with its hover, as it does on the card.
  const out = useCallback(
    (e: MouseEvent<SVGGElement>) => {
      const to = e.relatedTarget as Element | null
      if (!containerRef.current?.contains(to) && !fanLayer?.contains(to) && !to?.closest('[data-note-card]')) onLeave()
    },
    [containerRef, fanLayer, onLeave],
  )

  return (
    <>
      {createPortal(
        <div
          ref={setFanLayer}
          className={cn('pointer-events-none fixed z-40', FLAT_CLASS)}
          data-note-fan
          data-pug-no-capture
        />,
        document.body,
      )}
      {fanLayer
        ? chips.map((chip, i) => (
            <NoteMarker
              key={chip.key}
              chip={chip}
              active={chip.key === active}
              delay={staggerOf(i, settled)}
              plotHeight={innerHeight}
              marginLeft={margin.left}
              marginTop={margin.top}
              fanRef={fanRef}
              onHover={hover}
              onOut={out}
              {...props}
            />
          ))
        : null}
    </>
  )
})

const NoteMarker = memo(function NoteMarker({
  chip,
  active,
  delay,
  plotHeight,
  marginLeft,
  marginTop,
  fanRef,
  muted,
  onHover,
  onOut,
  onOpen,
}: MarkerProps & {
  chip: Chip
  active: boolean
  delay: number
  plotHeight: number
  marginLeft: number
  marginTop: number
  fanRef: RefObject<HTMLDivElement | null>
  onOut: (e: MouseEvent<SVGGElement>) => void
}) {
  // A title is what MarkerGroup keys its fan by.
  const markers = useMemo<ChartMarker[]>(
    () =>
      chip.notes.map(note => ({
        date: chip.first,
        title: note.id,
        icon: <NoteChip note={note} muted={muted.has(note.id)} />,
        onClick: () => onOpen([note], chip.key),
      })),
    [chip, muted, onOpen],
  )
  const { ranges, rim, line } = chip.look
  const allMuted = chip.notes.every(note => muted.has(note.id))
  const color = useCategoryColor(chip.notes[0].category, allMuted)
  return (
    <g
      data-note-marker={chip.key}
      className={cn(ranges && '[&_line]:[stroke-dasharray:none]', ranges && allMuted && '[&_line]:opacity-40')}
      style={
        {
          ...(allMuted && MUTED_COUNT_STYLE),
          // MarkerGroup draws its rim and its line in this.
          ...(rim && { '--chart-marker-border': color }),
        } as CSSProperties
      }
      onClick={() => onOpen(chip.notes, chip.key)}
      onMouseOut={onOut}
      {...ISOLATED}
    >
      <MarkerGroup
        x={chip.left + MARKER_SIZE / 2}
        y={MARKER_Y}
        markers={markers}
        size={MARKER_SIZE}
        iconFill
        isActive={active}
        showLine={line}
        lineHeight={plotHeight}
        maxFanned={STACK_SHOWN}
        animationDelay={delay}
        containerRef={fanRef}
        marginLeft={marginLeft}
        marginTop={marginTop}
        onHover={hovered => onHover(chip, hovered !== null)}
      />
    </g>
  )
})

interface ChipProps {
  muted: ReadonlySet<string>
  onCardChange: (key: string, open: boolean, close: () => void) => void
  pending: Annotation[]
  timeZone: string
}

// A pointer move along the chart draws the toolbar again, and none of these: all that they get stays the same.
const RailChips = memo(function RailChips({
  chips,
  settled,
  cardKey,
  ...props
}: ChipProps & { chips: Chip[]; settled: boolean; cardKey?: string }) {
  const numbersOf = useNoteNumbers()
  return chips.map((chip, i) => (
    <ChipButton
      key={chip.key}
      chip={chip}
      open={chip.key === cardKey}
      number={numbersOf(chip.notes)}
      delay={staggerOf(i, settled)}
      {...props}
    />
  ))
})

// Over its marker, which shows it: the button is for the keyboard and a screen reader, and its card opens for either.
const ChipButton = memo(function ChipButton({
  chip: { key, label, left, notes, live },
  open,
  number,
  delay,
  muted,
  onCardChange,
  pending,
  timeZone,
}: ChipProps & { chip: Chip; open: boolean; number: string; delay: number }) {
  const color = useCategoryColor(notes[0].category, muted.has(notes[0].id))
  return (
    <NoteHoverCard
      notes={notes}
      timeZone={timeZone}
      open={open}
      onOpenChange={(open, close) => onCardChange(key, open, close)}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        aria-disabled={notes.every(note => pending.includes(note)) || undefined}
        className={CHIP_CLASS}
        style={{ left, top: MARKER_TOP, width: MARKER_SIZE, height: MARKER_SIZE }}
        data-note-chip={key}
        data-note-number={number}
      >
        {live ? (
          // In with its marker, or it would hang over the plot alone until then. Its background keeps the marker's rim
          // from showing through a muted one.
          <LiveDot
            className="right-px bottom-px animate-in rounded-full bg-background fade-in fill-mode-backwards"
            style={{ color, animationDelay: `${delay}s` }}
          />
        ) : null}
      </button>
    </NoteHoverCard>
  )
})
