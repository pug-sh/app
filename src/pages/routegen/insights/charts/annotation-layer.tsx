import { timestampDate } from '@bufbuild/protobuf/wkt'
import { useAtomValue } from 'jotai'
import { Plus } from 'lucide-react'
import { memo, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { isChartInteractionPhase } from '@/components/charts/chart-phase'
import { emptyNote } from '@/data/annotations.atoms'
import { cn } from '@/lib/utils'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { useHoveredNote, useHoveredRange, useNoteNumbers, usePlacedNotes, useRangeSpans } from './chart-notes'
import { ISOLATED, keepFromDocument, leavePlot } from './chart-pointer'
import { edgeBucketHover } from './common'
import { type DateLabelFormatters, useDateLabels } from './date-labels'
import { fmtDay } from './helpers'
import { CHIP_FACE_CLASS, NoteChip, useCategoryColor } from './note-chip'
import { NoteHoverCard } from './note-hover-card'
import { noteShape } from './note-ranges'
import { formatNoteWhen, noteTitle } from './note-text'
import { openNotesAtom } from './notes-drawer-state'
import {
  CHIP_ICON,
  CHIP_SIZE,
  chipWidth,
  layoutRail,
  type RailChip,
  railHeight,
  STACK_OFFSET,
  STACK_SHOWN,
} from './rail-layout'
import { EdgeTabs, LiveDot, RailBar, SharedLane, WindowPill } from './rail-ranges'

// Centres a chip in the height of a rail with one lane, in px, so that a range's bar comes out from under its chip.
const CHIP_TOP = (railHeight(1) - CHIP_SIZE) / 2
// What a chart says in place of its notes when its window holds more than a read takes.
export const OVERFLOW_TEXT = 'Showing the earliest 1,000 notes: pick a shorter range for later ones'

// Draws the notes of the nearest AnnotationsProvider in a rail under a time-series chart's plot: a chip at each one's
// time and, for a member, a "+" at the hovered bucket. Clicking either opens the notes drawer. Renders nothing without
// a provider, or with notes turned off.
export const AnnotationLayer = memo(function AnnotationLayer() {
  const annotations = use(ChartAnnotationsContext)
  const labels = useDateLabels()
  return annotations?.on && labels ? <Rail annotations={annotations} labels={labels} /> : null
})

// The chart shell draws a child flagged this way after its interaction overlay and outside its
// reveal clip, as it does its own markers.
AnnotationLayer.displayName = 'AnnotationLayer'
Object.assign(AnnotationLayer, { __isPostOverlay: true })

const CHIP_CLASS = 'absolute cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
// Isolated, so a stack's faces overlap each other alone.
const NOTED_CLASS = cn(
  'isolate flex items-center aria-disabled:cursor-default',
  'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-120',
)
// Waits for the pointer to settle, so it doesn't flash along the rail, and stays once a finger lifts. Until then
// it is see-through, not `invisible`, which would take it from the keyboard too.
const ADD_CLASS = cn(
  // Under the pointer it drops the delay, not the animation, which would play again once the pointer leaves.
  'animate-in text-muted-foreground delay-150 fade-in fill-mode-backwards hover:text-foreground hover:delay-0 focus-visible:delay-0 print:hidden',
  'opacity-0 focus-visible:opacity-100 data-hovered:opacity-100 data-end:opacity-100 pointer-coarse:data-last:opacity-100',
  'pointer-events-none data-hovered:pointer-events-auto data-end:pointer-events-auto pointer-coarse:data-last:pointer-events-auto',
)

// key names it by its earliest note, so an edit to its notes, or a chip coming before it, leaves it the same element,
// and is never a bar's, which goes by its note's id. bucket is the one that note is in. The others are a lone range's:
// whether it is shorter than a bucket, whether it is still going, and the day it started when that was before them all.
type Chip = RailChip & {
  key: string
  bucket: Date
  label: string
  brief?: boolean
  live?: boolean
  started?: string
}
// The note a chip starts at, by where each of its notes is at: a range that started before the window is at its start.
const earliest = ({ notes, first }: RailChip, at: ReadonlyMap<Annotation, Date>) =>
  notes.find(note => at.get(note)?.getTime() === first.getTime()) ?? notes[0]
// The card of the chip or bar under the pointer, or of the chip with the keyboard's focus. key is the chip's, or the id
// of the bar's note.
type OpenCard = { key: string; close: () => void }

const useChips = ({ keyOf, timeZone }: ChartAnnotations, labels: DateLabelFormatters) => {
  const { xScale, innerWidth, composedBarDataKeys } = useChartStable()
  const { chips: placed, bucketAt, muted } = usePlacedNotes()
  return useMemo(() => {
    // A bar stands centred on its bucket's start, so at its own time a note from after noon would sit nearer the next
    // day's bar.
    const x = (time: Date) => xScale(composedBarDataKeys ? bucketAt(time) : time)
    const at = new Map(placed.map(each => [each.note, each.at]))
    const chips: Chip[] = []
    for (const chip of layoutRail(placed, x, innerWidth, muted)) {
      const bucket = bucketAt(chip.first)
      const key = `chip ${keyOf(earliest(chip, at))}`
      const [note, ...others] = chip.notes
      if (others.length > 0 || noteShape(note) === 'point') {
        const from = labels.tooltip(bucket)
        const to = labels.tooltip(bucketAt(chip.last))
        const what = others.length > 0 ? `${chip.notes.length} notes` : noteTitle(note.text)
        chips.push({ ...chip, key, bucket, label: `${what}, ${from === to ? from : `${from} to ${to}`}` })
        continue
      }
      const range = placed.find(each => each.note === note)
      const start = range?.startedBefore && note.startTime ? timestampDate(note.startTime) : undefined
      chips.push({
        ...chip,
        key,
        bucket,
        label: `${noteTitle(note.text)}, ${formatNoteWhen(note, timeZone)}`,
        brief: range?.brief,
        live: range?.live,
        started: start && `started ${fmtDay(start, timeZone)}`,
      })
    }
    return chips
  }, [keyOf, labels, timeZone, xScale, innerWidth, composedBarDataKeys, placed, bucketAt, muted])
}

function Rail({ annotations, labels }: { annotations: ChartAnnotations; labels: DateLabelFormatters }) {
  const stable = useChartStable()
  const { xAccessor, xScale, margin, innerWidth, innerHeight, containerRef, chartPhase } = stable
  const container = useChartPortalContainer(containerRef)
  const { tooltipData } = useChartHover()
  const { starts, byBucket, whole, room, muted } = usePlacedNotes()
  const chips = useChips(annotations, labels)
  const spans = useRangeSpans()
  const pressed = useRef<Element>(undefined)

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
  // Before it paints, or the crosshair would show beside the chip's own line for a frame.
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

  const hoveredRow = edgeBucketHover(tooltipData, stable)?.point
  const hovered = hoveredRow && xAccessor(hoveredRow).getTime()
  // The bucket last hovered, or moved to with the arrow keys.
  const [last, setLast] = useState(hovered)
  if (hovered !== undefined && hovered !== last) setLast(hovered)
  // Whether notes that start in a bucket have a chip there, from which a person adds to them. One over the whole window
  // has its pill instead.
  const hasChip = (bucket: number) => byBucket.get(bucket)?.some(note => !whole.includes(note))
  // Never nowhere, or the keyboard couldn't add a chart's first note. With a mouse off the chart it rests at the
  // strip's end, where it shows, so a person sees where to add one; a finger leaves it where it lifted. Not while the
  // drawer is open, which takes the "+" that opened it to give the focus back to.
  const end = starts.at(-1)?.getTime()
  const rests = hovered === undefined && input === 'mouse' && !drawerOpen
  const candidate = rests ? end : (starts.find(start => start.getTime() === last)?.getTime() ?? end)
  const addsAt = annotations.canWrite && candidate !== undefined && !hasChip(candidate) ? candidate : undefined

  // The chart reads its hover off its own plot, so a pointer on the rail is handed to it as one on the plot.
  const plotRef = useRef<SVGGElement>(null)
  const hoverPlot = (clientX: number) =>
    plotRef.current?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX }))

  if (!container || !isChartInteractionPhase(chartPhase)) return null

  const hoverBucket = (bucket: Date) => hoverPlot(container.getBoundingClientRect().left + margin.left + xScale(bucket))

  // The chip or "+" an event is on.
  const hitAt = (target: EventTarget) => {
    const button = (target as Element).closest('button')
    if (!button) return undefined
    const { noteChip, noteAdd } = button.dataset
    const chip = chips.find(({ key }) => key === noteChip)
    return { button, chip, bucket: chip?.bucket ?? new Date(Number(noteAdd)) }
  }
  const chipOf = (key?: string) => container.querySelector<HTMLElement>(`[data-note-chip="${key}"]`)

  const open = (notes: Annotation[], from: HTMLElement) => {
    const ids = notes.filter(note => !annotations.pending.includes(note)).map(({ id }) => id)
    if (ids.length === 0) return
    // The drawer covers the chart, so nothing else ends its hover.
    leavePlot(plotRef.current)
    annotations.open(ids, from)
  }

  // The arrow keys go along the chips and, for a member, the buckets without one, since a tab stop on each of those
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

  // In the rail, or above it where another bucket's chip has the "+"'s place.
  const placeAdd = (ms: number) => {
    const left = xScale(new Date(ms)) - CHIP_SIZE / 2
    const covered = chips.some(chip => chip.left < left + CHIP_SIZE && left < chip.left + chipWidth(chip.notes.length))
    return { left, top: covered ? CHIP_TOP - CHIP_SIZE : CHIP_TOP }
  }

  const strip = { left: margin.left, top: margin.top + innerHeight, height: room.rail }

  return (
    <g ref={plotRef} onMouseMove={keepFromDocument} onMouseOut={keepFromDocument}>
      {lit ? (
        <line
          data-note-hairline
          className="pointer-events-none print:hidden"
          x1={lit.x}
          x2={lit.x}
          y1={0}
          y2={innerHeight + CHIP_TOP}
          stroke="var(--chart-crosshair)"
          strokeDasharray="3 3"
        />
      ) : null}
      {createPortal(
        <div className="contents" data-chart-notes {...ISOLATED}>
          {annotations.overflow ? (
            // Over the plot's bottom left corner, where the line is least often: the strip holds the chips.
            <p
              className="pointer-events-none absolute -translate-y-full rounded-sm bg-background/80 px-1 text-xs text-muted-foreground"
              style={{ left: margin.left + 4, top: margin.top + innerHeight - 4 }}
            >
              {OVERFLOW_TEXT}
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
            // A toolbar, so a screen reader hands it the arrow keys.
            <div
              role="toolbar"
              aria-label="Notes"
              className="absolute"
              style={{ ...strip, width: innerWidth }}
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
              <EdgeTabs
                chips={chips}
                continues={spans.some(({ continues }) => continues)}
                plotWidth={innerWidth}
                top={CHIP_TOP}
              />
              <RailChips
                chips={chips}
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
                  aria-label={`Add a note, ${labels.tooltip(new Date(addsAt))}`}
                  className={cn(CHIP_FACE_CLASS, CHIP_CLASS, ADD_CLASS)}
                  style={{ ...placeAdd(addsAt), width: CHIP_SIZE, height: CHIP_SIZE }}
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

interface ChipProps {
  muted: ReadonlySet<string>
  onCardChange: (key: string, open: boolean, close: () => void) => void
  pending: Annotation[]
  timeZone: string
}

// A pointer move along the chart draws the rail again, and none of these: all that they get stays the same.
const RailChips = memo(function RailChips({ chips, ...props }: ChipProps & { chips: Chip[] }) {
  const numbersOf = useNoteNumbers()
  return chips.map(chip => <ChipButton key={chip.key} chip={chip} number={numbersOf(chip.notes)} {...props} />)
})

const ChipButton = memo(function ChipButton({
  chip: { key, label, left, notes, brief, live },
  number,
  muted,
  onCardChange,
  pending,
  timeZone,
}: ChipProps & { chip: Chip; number: string }) {
  // With the top one from another chart, they all are.
  const allMuted = muted.has(notes[0].id)
  return (
    <NoteHoverCard notes={notes} timeZone={timeZone} onOpenChange={(open, close) => onCardChange(key, open, close)}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        aria-disabled={notes.every(note => pending.includes(note)) || undefined}
        className={cn(CHIP_CLASS, NOTED_CLASS)}
        style={{ left, top: CHIP_TOP, width: chipWidth(notes.length), height: CHIP_SIZE }}
        data-note-chip={key}
        data-note-number={number}
      >
        {notes.slice(0, STACK_SHOWN).map((note, depth) => (
          <NoteChip
            key={note.id}
            note={note}
            muted={muted.has(note.id)}
            style={{ marginLeft: depth > 0 ? STACK_OFFSET - CHIP_SIZE : 0, zIndex: STACK_SHOWN - depth }}
          />
        ))}
        {notes.length > STACK_SHOWN ? (
          <span className={cn('pl-1 text-xs tabular-nums', allMuted && 'text-muted-foreground')}>
            +{notes.length - STACK_SHOWN}
          </span>
        ) : null}
        {brief ? <Bracket note={notes[0]} muted={allMuted} live={live} /> : null}
      </button>
    </NoteHoverCard>
  )
})

// Under the chip of a range too short for a bar, and in front of any other's bar there, as the chip is.
function Bracket({ note, muted, live }: { note: Annotation; muted: boolean; live?: boolean }) {
  const color = useCategoryColor(note.category, muted)
  return (
    <span
      aria-hidden
      data-note-bracket
      className="absolute inset-x-1 top-full h-1 rounded-b-sm border border-t-0 bg-background"
      style={{ borderColor: color }}
    >
      {live ? <LiveDot color={color} className="top-0 -right-0.75" /> : null}
    </span>
  )
}
