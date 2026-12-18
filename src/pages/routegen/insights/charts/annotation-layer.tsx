import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Plus } from 'lucide-react'
import {
  type Dispatch,
  memo,
  type SetStateAction,
  type SyntheticEvent,
  use,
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
import { cn } from '@/lib/utils'
import { useBucketNotes, useDrawnBuckets } from './annotation-buckets'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { edgeBucketHover } from './common'
import { type DateLabelFormatters, useDateLabels, useSetNoteCardOpen } from './date-labels'
import { CHIP_FACE_CLASS, NoteChip } from './note-chip'
import { NoteHoverCard } from './note-hover-card'
import { noteTitle } from './note-text'
import {
  CHIP_ICON,
  CHIP_SIZE,
  chipWidth,
  layoutRail,
  RAIL_HEIGHT,
  type RailChip,
  STACK_OFFSET,
  STACK_SHOWN,
} from './rail-layout'

// Centres a chip in the rail's height, in px.
const CHIP_TOP = (RAIL_HEIGHT - CHIP_SIZE) / 2
// What a chart says in place of its notes when its window holds more than a read takes.
export const OVERFLOW_TEXT = 'Showing the earliest 1,000 notes: pick a shorter range for later ones'

// React bubbles a portal's events up the component tree, so a pointer on the rail would otherwise reach the chart's own
// handlers: moving its crosshair, or starting a drag selection. This ends it there for React, which asks before each
// component. stopPropagation would end it for the document too, where a chip's card hears the pointer on its way to it.
const keepFromChart = (e: SyntheticEvent) => {
  e.isPropagationStopped = () => true
}
// A mouseup still reaches it, or a drag that ends here would never end for the chart.
const ISOLATED = {
  onMouseDown: keepFromChart,
  onMouseMove: keepFromChart,
  onTouchStart: keepFromChart,
  onTouchMove: keepFromChart,
  onTouchEnd: keepFromChart,
}

// The other way round, for the mouse events the rail makes up for the chart: a card would take them for the pointer's.
const keepFromDocument = (e: SyntheticEvent) => {
  if (e.target === e.currentTarget) e.nativeEvent.stopPropagation()
}

// Draws the notes of the nearest AnnotationsProvider in a rail under a time-series chart's plot: a chip at each one's
// time and, for a member, a "+" at the hovered bucket. Clicking either opens the notes drawer. Renders nothing without a
// provider.
export const AnnotationLayer = memo(function AnnotationLayer() {
  const annotations = use(ChartAnnotationsContext)
  const labels = useDateLabels()
  return annotations && labels ? <Rail annotations={annotations} labels={labels} /> : null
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
  'opacity-0 focus-visible:opacity-100 data-hovered:opacity-100 pointer-coarse:data-last:opacity-100',
  'pointer-events-none data-hovered:pointer-events-auto pointer-coarse:data-last:pointer-events-auto',
)

// key names it by its earliest note, so an edit to its notes, or a chip coming before it, leaves it the same element.
// bucket is the one that note is in.
type Chip = RailChip & { key: string; bucket: Date; when: string; label: string }
const earliest = ({ notes, first }: RailChip) =>
  notes.find(({ startTime }) => startTime && timestampDate(startTime).getTime() === first.getTime()) ?? notes[0]
// The card of the chip under the pointer, or with the keyboard's focus. key is the chip's.
type OpenCard = { key: string; close: () => void }

const useChips = ({ notes, keyOf }: ChartAnnotations, labels: DateLabelFormatters) => {
  const { xScale, innerWidth, composedBarDataKeys } = useChartStable()
  const { starts, end, bucketAt } = useDrawnBuckets(labels)
  return useMemo(() => {
    if (!end || starts.length === 0) return []
    // A bar stands centred on its bucket's start, so at its own time a note from after noon would sit nearer the next
    // day's bar.
    const x = (time: Date) => xScale(composedBarDataKeys ? bucketAt(time) : time)
    const chips: Chip[] = []
    for (const chip of layoutRail(notes, x, innerWidth, starts[0], end)) {
      const bucket = bucketAt(chip.first)
      const from = labels.tooltip(bucket)
      const to = labels.tooltip(bucketAt(chip.last))
      const when = from === to ? from : `${from} to ${to}`
      const what = chip.notes.length === 1 ? noteTitle(chip.notes[0].text) : `${chip.notes.length} notes`
      chips.push({ ...chip, key: keyOf(earliest(chip)), bucket, when, label: `${what}, ${when}` })
    }
    return chips
  }, [notes, keyOf, labels, xScale, innerWidth, composedBarDataKeys, starts, end, bucketAt])
}

function Rail({ annotations, labels }: { annotations: ChartAnnotations; labels: DateLabelFormatters }) {
  const stable = useChartStable()
  const { xAccessor, xScale, margin, innerWidth, innerHeight, containerRef, chartPhase } = stable
  const container = useChartPortalContainer(containerRef)
  const { tooltipData } = useChartHover()
  const { starts } = useDrawnBuckets(labels)
  const buckets = useBucketNotes(labels)
  const chips = useChips(annotations, labels)
  const pressed = useRef<Element>(undefined)

  const [card, setCard] = useState<OpenCard>()
  const lit = chips.find(({ key }) => key === card?.key)
  // A chip that goes takes its card with it, and nothing says that closed.
  if (card && !lit) setCard(undefined)

  // Before it paints, or the crosshair would show beside the chip's own line for a frame.
  const setNoteCardOpen = useSetNoteCardOpen()
  const cardOpen = lit !== undefined
  useLayoutEffect(() => {
    setNoteCardOpen(cardOpen)
    return () => setNoteCardOpen(false)
  }, [cardOpen, setNoteCardOpen])

  // Whether the chart's hover is at the button with the keyboard's focus. That stays there as the pointer moves over the
  // chart, whose one hover then goes with the pointer.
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

  const hoveredRow = edgeBucketHover(tooltipData, stable)?.point
  const hovered = hoveredRow && xAccessor(hoveredRow).getTime()
  // The bucket last hovered, or moved to with the arrow keys.
  const [last, setLast] = useState(hovered)
  if (hovered !== undefined && hovered !== last) setLast(hovered)
  // Never nowhere, or the keyboard couldn't add a chart's first note.
  const candidate = (starts.find(start => start.getTime() === last) ?? starts.at(-1))?.getTime()
  const addsAt = annotations.canWrite && candidate !== undefined && !buckets.has(candidate) ? candidate : undefined

  // The chart reads its hover off its own plot, so a pointer on the rail is handed to it as one on the plot.
  const plotRef = useRef<SVGGElement>(null)
  const hoverPlot = (clientX: number) =>
    plotRef.current?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX }))
  const leavePlot = () =>
    plotRef.current?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: container }))

  if (!container || !isChartInteractionPhase(chartPhase)) return null

  const hoverBucket = (bucket: Date) => hoverPlot(container.getBoundingClientRect().left + margin.left + xScale(bucket))

  // The chip or "+" an event is on.
  const hitAt = (target: EventTarget) => {
    const button = (target as Element).closest('button')
    if (!button) return undefined
    const { noteChip, noteAdd } = button.dataset
    const chip = chips.find(({ key }) => key === noteChip)
    const bucket = chip?.bucket ?? new Date(Number(noteAdd))
    return { button, chip, bucket, x: chip?.x ?? xScale(bucket) }
  }

  // The arrow keys go along the chips and, for a member, the buckets without notes, since a tab stop on each of those
  // would put dozens in a chart's way.
  const focusNext = (from: number, step: number) => {
    const empty = annotations.canWrite ? starts.filter(start => !buckets.has(start.getTime())) : []
    const stops = [
      ...chips.map(({ key, x }) => ({ x, add: undefined, selector: `[data-note-chip="${key}"]` })),
      ...empty.map(start => {
        const add = start.getTime()
        return { x: xScale(start), add, selector: `[data-note-add="${add}"]` }
      }),
    ]
    const [next] = stops.filter(({ x }) => (x - from) * step > 0).sort((a, b) => (a.x - b.x) * step)
    if (!next) return
    flushSync(() => {
      leavePlot()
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

  const strip = { left: margin.left, top: margin.top + innerHeight, height: RAIL_HEIGHT }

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
        <>
          {annotations.overflow ? (
            // Over the plot's bottom left corner, where the line is least often: the strip holds the chips.
            <p
              className="pointer-events-none absolute -translate-y-full rounded-sm bg-background/80 px-1 text-xs text-muted-foreground"
              style={{ left: margin.left + 4, top: margin.top + innerHeight - 4 }}
            >
              {OVERFLOW_TEXT}
            </p>
          ) : null}
          {chips.length > 0 || annotations.canWrite ? (
            // A toolbar, so a screen reader hands it the arrow keys.
            <div
              role="toolbar"
              aria-label="Notes"
              className="absolute"
              style={{ ...strip, width: innerWidth }}
              {...ISOLATED}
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
                if (e.pointerType === 'touch') leavePlot()
              }}
              onPointerDown={e => {
                const hit = hitAt(e.target)
                pressed.current = hit?.button
                // The chart draws its hover a frame late, so the last move could still take the "+" away. A
                // finger makes no such moves, and one that slides off sends no click to end the hover.
                if (hit && e.pointerType !== 'touch') hoverBucket(hit.bucket)
              }}
              onClick={e => {
                const hit = hitAt(e.target)
                const wasPressed = pressed.current === hit?.button
                pressed.current = undefined
                // A tap on the chart draws a "+" under the finger, and the tap's own click lands on it. One from
                // the keyboard or a screen reader has no press, and no pointer either.
                if (!hit || ((e.nativeEvent as PointerEvent).pointerType && !wasPressed)) return
                const ids = hit.chip?.notes.filter(note => !annotations.pending.includes(note)).map(({ id }) => id)
                if (ids?.length === 0) return
                // The drawer covers the chart, so nothing else ends its hover.
                leavePlot()
                if (ids) annotations.open(ids, hit.button)
                else annotations.compose({ text: '', start: hit.bucket }, hit.button)
              }}
              onFocus={e => {
                const hit = hitAt(e.target)
                if (!hit || !e.target.matches(':focus-visible')) return
                setFocusHovers(true)
                hoverBucket(hit.bucket)
              }}
              onBlur={() => {
                if (!focusHovers) return
                setFocusHovers(false)
                leavePlot()
              }}
              onKeyDown={e => {
                const hit = hitAt(e.target)
                const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                if (!hit || step === 0) return
                e.preventDefault()
                focusNext(hit.x, step)
              }}
            >
              {chips.map(chip => (
                <ChipButton
                  key={chip.key}
                  chip={chip}
                  setCard={setCard}
                  pending={annotations.pending}
                  timeZone={annotations.timeZone}
                />
              ))}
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
                >
                  <Plus aria-hidden size={CHIP_ICON} />
                </button>
              )}
            </div>
          ) : null}
        </>,
        container,
      )}
    </g>
  )
}

// Its handlers are the rail's, so a pointer move along the chart draws no chip again.
const ChipButton = memo(function ChipButton({
  chip: { key, label, left, notes },
  setCard,
  pending,
  timeZone,
}: {
  chip: Chip
  setCard: Dispatch<SetStateAction<OpenCard | undefined>>
  pending: Annotation[]
  timeZone: string
}) {
  return (
    <NoteHoverCard
      notes={notes}
      pending={pending}
      timeZone={timeZone}
      onOpenChange={(open, close) =>
        setCard(last => {
          if (open) return { key, close }
          // Another's may have opened before this one closed.
          return last?.key === key ? undefined : last
        })
      }
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        aria-disabled={notes.every(note => pending.includes(note)) || undefined}
        className={cn(CHIP_CLASS, NOTED_CLASS)}
        style={{ left, top: CHIP_TOP, width: chipWidth(notes.length), height: CHIP_SIZE }}
        data-note-chip={key}
      >
        {notes.slice(0, STACK_SHOWN).map((note, depth) => (
          <NoteChip
            key={note.id}
            note={note}
            plain={pending.includes(note)}
            style={{ marginLeft: depth > 0 ? STACK_OFFSET - CHIP_SIZE : 0, zIndex: STACK_SHOWN - depth }}
          />
        ))}
        {notes.length > STACK_SHOWN ? (
          <span className="pl-1 text-xs tabular-nums">+{notes.length - STACK_SHOWN}</span>
        ) : null}
      </button>
    </NoteHoverCard>
  )
})
