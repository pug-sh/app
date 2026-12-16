import { Plus } from 'lucide-react'
import { memo, type SyntheticEvent, use, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { isChartInteractionPhase } from '@/components/charts/chart-phase'
import { cn } from '@/lib/utils'
import { useBucketNotes, useDrawnBuckets } from './annotation-buckets'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { edgeBucketHover } from './common'
import { type DateLabelFormatters, useDateLabels } from './date-labels'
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
export const OVERFLOW_TEXT = 'Over 1,000 notes: pick a shorter range'

const stop = (e: SyntheticEvent) => e.stopPropagation()

// React bubbles a portal's events up the component tree, so a pointer on the rail would otherwise reach the chart's own
// handlers: moving its crosshair, or starting a drag selection. A mouseup still does, or a drag that ends here would
// never end for the chart.
const ISOLATED = {
  onMouseDown: stop,
  onMouseMove: stop,
  onTouchStart: stop,
  onTouchMove: stop,
  onTouchEnd: stop,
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

// bucket is the one its first note is in, which names its key: an edit to its notes leaves it the same element.
type Chip = RailChip & { key: string; bucket: Date; when: string; label: string }

const useChips = (notes: Annotation[], labels: DateLabelFormatters) => {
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
      const nth = chips.filter(other => other.bucket === bucket).length
      chips.push({ ...chip, key: `${bucket.getTime()}.${nth}`, bucket, when, label: `${what}, ${when}` })
    }
    return chips
  }, [notes, labels, xScale, innerWidth, composedBarDataKeys, starts, end, bucketAt])
}

function Rail({ annotations, labels }: { annotations: ChartAnnotations; labels: DateLabelFormatters }) {
  const stable = useChartStable()
  const { xAccessor, xScale, margin, innerWidth, innerHeight, containerRef, chartPhase } = stable
  const container = useChartPortalContainer(containerRef)
  const { tooltipData } = useChartHover()
  const { starts } = useDrawnBuckets(labels)
  const buckets = useBucketNotes(labels)
  const chips = useChips(annotations.notes, labels)
  // The keys of the buttons under the pointer and with the keyboard's focus.
  const [pointed, setPointed] = useState<string>()
  const [focused, setFocused] = useState<string>()
  const pressed = useRef<Element>(undefined)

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
    return { button, chip, key: noteChip ?? noteAdd, bucket, x: chip?.x ?? xScale(bucket) }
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

  const lit = chips.find(({ key }) => key === (pointed ?? focused))
  const strip = { left: margin.left, top: margin.top + innerHeight, height: RAIL_HEIGHT }

  return (
    <g ref={plotRef}>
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
            <p className="pointer-events-none absolute flex items-center text-xs text-muted-foreground" style={strip}>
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
                // React bubbles the moves on a chip's card here too, though it is drawn at the end of the page.
                if (!e.currentTarget.contains(e.target as Node)) return
                const hit = hitAt(e.target)
                // A press keeps its bucket: a move to the next one would take the "+" from under the click.
                if (hit && e.buttons !== 0) return
                setPointed(hit?.key)
                if (hit?.chip) hoverBucket(hit.bucket)
                else hoverPlot(e.clientX)
              }}
              onPointerLeave={e => {
                setPointed(undefined)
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
                setPointed(undefined)
                leavePlot()
                if (ids) annotations.open(ids, hit.button)
                else annotations.compose({ text: '', start: hit.bucket }, hit.button)
              }}
              onFocus={e => {
                const hit = hitAt(e.target)
                if (!hit || !e.target.matches(':focus-visible')) return
                setFocused(hit.key)
                hoverBucket(hit.bucket)
              }}
              onBlur={() => {
                if (focused === undefined) return
                setFocused(undefined)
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
              <RailChips chips={chips} pending={annotations.pending} timeZone={annotations.timeZone} />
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

// Every chip of the rail. Their handlers are the rail's, so a pointer move along the chart draws none of them again.
const RailChips = memo(function RailChips({
  chips,
  pending,
  timeZone,
}: {
  chips: Chip[]
  pending: Annotation[]
  timeZone: string
}) {
  return chips.map(({ key, label, left, notes }) => (
    <NoteHoverCard key={key} notes={notes} timeZone={timeZone}>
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
            style={{ marginLeft: depth > 0 ? STACK_OFFSET - CHIP_SIZE : 0, zIndex: STACK_SHOWN - depth }}
          />
        ))}
        {notes.length > STACK_SHOWN ? (
          <span className="pl-1 text-xs tabular-nums">+{notes.length - STACK_SHOWN}</span>
        ) : null}
      </button>
    </NoteHoverCard>
  ))
})
