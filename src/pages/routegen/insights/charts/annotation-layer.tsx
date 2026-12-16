import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { atom, useAtomValue } from 'jotai'
import { Pencil, Plus, StickyNote, Trash2 } from 'lucide-react'
import { memo, type SyntheticEvent, use, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { isChartInteractionPhase } from '@/components/charts/chart-phase'
import { Button } from '@/components/ui/button'
import { PopoverContent, PopoverTitle } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { useBucketNotes, useDrawnBuckets } from './annotation-buckets'
import { linkedSite, NoteBody } from './annotation-note'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { edgeBucketHover } from './common'
import { type DateLabelFormatters, useDateLabels } from './date-labels'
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
import { siteIconAtom } from './site-icon'

// Centres a chip in the rail's height, in px.
const CHIP_TOP = (RAIL_HEIGHT - CHIP_SIZE) / 2
// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500
// What a chart says in place of its notes when its window holds more than a read takes.
export const OVERFLOW_TEXT = 'Over 1,000 notes: pick a shorter range'

const stop = (e: SyntheticEvent) => e.stopPropagation()

// React bubbles a portal's events up the component tree, so a pointer on the rail or in the popover
// would otherwise reach the chart's own handlers: moving its crosshair, or starting a drag
// selection. A mouseup still does, or a drag that ends here would never end for the chart.
const ISOLATED = {
  onMouseDown: stop,
  onMouseMove: stop,
  onTouchStart: stop,
  onTouchMove: stop,
  onTouchEnd: stop,
}

// Draws the notes of the nearest AnnotationsProvider in a rail under a time-series chart's plot: a chip at each one's
// time and, for a member, a "+" at the hovered bucket. Clicking either opens a popover. Renders nothing without a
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
const FACE_CLASS = 'flex items-center justify-center rounded-full border bg-background dark:border-foreground/15'
// Above the "+", which stays under the chip of the note it just added.
const NOTED_CLASS =
  'z-2 flex items-center motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-120'
// Waits for the pointer to settle, so it doesn't flash along the rail, and stays once a finger lifts. Until then
// it is see-through, not `invisible`, which would take it from the keyboard too.
const ADD_CLASS = cn(
  // Under the pointer it drops the delay, not the animation, which would play again once the pointer leaves.
  'z-1 animate-in text-muted-foreground delay-150 fade-in fill-mode-backwards hover:text-foreground hover:delay-0 focus-visible:delay-0 print:hidden',
  'opacity-0 focus-visible:opacity-100 data-hovered:opacity-100 data-popup-open:opacity-100 pointer-coarse:data-last:opacity-100',
  'pointer-events-none data-hovered:pointer-events-auto data-popup-open:pointer-events-auto pointer-coarse:data-last:pointer-events-auto',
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
  const { starts, bucketAt } = useDrawnBuckets(labels)
  const buckets = useBucketNotes(labels)
  const chips = useChips(annotations.notes, labels)
  // The keys of the buttons under the pointer and with the keyboard's focus.
  const [pointed, setPointed] = useState<string>()
  const [focused, setFocused] = useState<string>()
  // One popover per chart, moved between a chip, by its key, and a "+", by its bucket's ms.
  const [popover] = useState(() => PopoverPrimitive.createHandle<string | number>())
  // The button the popover hangs off while it is open.
  const [openButton, setOpenButton] = useState<Element>()
  const pressedButton = useRef<Element>(undefined)
  // Base UI keeps a popover open when its button goes, as a chip does with its last note.
  useEffect(() => {
    if (openButton?.isConnected === false) popover.close()
  })

  const hoveredRow = edgeBucketHover(tooltipData, stable)?.point
  const hovered = hoveredRow && xAccessor(hoveredRow).getTime()
  // The bucket last hovered, or moved to with the arrow keys.
  const [last, setLast] = useState(hovered)
  if (hovered !== undefined && hovered !== last) setLast(hovered)
  // Never nowhere, or the keyboard couldn't add a chart's first note.
  const addsAt = (starts.find(start => start.getTime() === last) ?? starts.at(-1))?.getTime()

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
    const covered =
      !buckets.has(ms) &&
      chips.some(chip => chip.left < left + CHIP_SIZE && left < chip.left + chipWidth(chip.notes.length))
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
        <PopoverPrimitive.Root
          handle={popover}
          onOpenChange={(open, { trigger }) => setOpenButton(open ? trigger : undefined)}
        >
          {({ payload: opened }) => {
            const openedChip = chips.find(({ key }) => key === opened)
            const openedAdd = starts.find(start => start.getTime() === opened)
            const openedBucket = openedChip?.bucket ?? openedAdd
            // The popover hangs off the "+" it opened on until it has faded out, though the note it adds gets a chip.
            const adds = [...new Set(annotations.canWrite ? [openedAdd?.getTime(), addsAt] : [])]
              .filter(ms => ms !== undefined)
              .filter(ms => ms === opened || !buckets.has(ms))
            return (
              <>
                {annotations.overflow ? (
                  <p
                    className="pointer-events-none absolute flex items-center text-xs text-muted-foreground"
                    style={strip}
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
                      const hit = hitAt(e.target)
                      // A press keeps its bucket: a move to the next one would take the "+" from under the click.
                      if (hit && (e.buttons !== 0 || openButton)) return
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
                      pressedButton.current = hit?.button
                      // The chart draws its hover a frame late, so the last move could still take the "+" away. A
                      // finger makes no such moves, and one that slides off sends no click to end the hover.
                      if (hit && e.pointerType !== 'touch') hoverBucket(hit.bucket)
                    }}
                    onClickCapture={e => {
                      const hit = hitAt(e.target)
                      if (!hit) return
                      // A tap on the chart draws a "+" under the finger, and the tap's own click lands on it. One from
                      // the keyboard or a screen reader has no press, and no pointer either.
                      const { pointerType } = e.nativeEvent as PointerEvent
                      if (pointerType && pressedButton.current !== hit.button) e.stopPropagation()
                      else leavePlot()
                      pressedButton.current = undefined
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
                    <RailChips chips={chips} />
                    {adds.map(ms => (
                      <PopoverPrimitive.Trigger
                        key={ms}
                        payload={ms}
                        aria-label={`Add a note, ${labels.tooltip(new Date(ms))}`}
                        className={cn(CHIP_CLASS, FACE_CLASS, ADD_CLASS)}
                        style={{ ...placeAdd(ms), width: CHIP_SIZE, height: CHIP_SIZE }}
                        data-note-add={ms}
                        data-hovered={ms === hovered || undefined}
                        data-last={ms === last || undefined}
                      >
                        <Plus aria-hidden size={CHIP_ICON} />
                      </PopoverPrimitive.Trigger>
                    ))}
                  </div>
                ) : null}
                {opened === undefined ? null : (
                  <PopoverContent
                    side="bottom"
                    // Hidden, not dropped, once its button is gone: Base UI never finishes closing a popup that isn't
                    // there, and would show it again when the bucket comes back.
                    className={cn('max-h-(--available-height) w-64 overflow-y-auto', !openedBucket && 'hidden')}
                    data-pug-no-capture
                    {...ISOLATED}
                    // To the chart the popover is still its plot, so its hover would stay on underneath.
                    onMouseEnter={leavePlot}
                  >
                    {openedBucket ? (
                      <BucketPanel
                        key={opened}
                        // At a chip's own time, or the note would get a chip of its own, beside the list it was added in.
                        start={openedChip?.first ?? openedBucket}
                        when={openedChip?.when ?? labels.tooltip(openedBucket)}
                        formatTime={date => labels.within(date, bucketAt(date))}
                        notes={openedChip?.notes ?? buckets.get(openedBucket.getTime()) ?? []}
                        annotations={annotations}
                        onClose={() => popover.close()}
                      />
                    ) : null}
                  </PopoverContent>
                )}
              </>
            )
          }}
        </PopoverPrimitive.Root>,
        container,
      )}
    </g>
  )
}

// Every chip of the rail. Their handlers are the rail's, so a pointer move along the chart draws none of them again.
const RailChips = memo(function RailChips({ chips }: { chips: Chip[] }) {
  return chips.map(({ key, label, left, notes }) => (
    <PopoverPrimitive.Trigger
      key={key}
      payload={key}
      aria-label={label}
      className={cn(CHIP_CLASS, NOTED_CLASS)}
      style={{ left, top: CHIP_TOP, width: chipWidth(notes.length), height: CHIP_SIZE }}
      data-note-chip={key}
    >
      {notes.slice(0, STACK_SHOWN).map((note, depth) => (
        <NoteFace key={note.id} note={note} depth={depth} />
      ))}
      {notes.length > STACK_SHOWN ? (
        <span className="pl-1 text-xs tabular-nums">+{notes.length - STACK_SHOWN}</span>
      ) : null}
    </PopoverPrimitive.Trigger>
  ))
})

const NO_SITE = atom(null)

// One note of a chip, under the depth others of its stack: the icon of the first site it links to, or a plain one.
function NoteFace({ note, depth }: { note: Annotation; depth: number }) {
  const site = linkedSite(note.text)
  const siteIcon = useAtomValue(site ? siteIconAtom(site) : NO_SITE)
  return (
    <span
      data-chip-face
      className={cn(FACE_CLASS, 'shrink-0')}
      style={{
        width: CHIP_SIZE,
        height: CHIP_SIZE,
        marginLeft: depth > 0 ? STACK_OFFSET - CHIP_SIZE : 0,
        zIndex: STACK_SHOWN - depth,
      }}
    >
      {siteIcon ? (
        <img
          src={siteIcon}
          alt=""
          draggable={false}
          width={CHIP_ICON}
          height={CHIP_ICON}
          className="rounded-[3px] object-contain"
        />
      ) : (
        <StickyNote aria-hidden size={CHIP_ICON} className={cn(note.origin === Origin.BURST && 'text-warning')} />
      )}
    </span>
  )
}

function BucketPanel({
  start,
  when,
  formatTime,
  notes,
  annotations,
  onClose,
}: {
  start: Date
  when: string
  formatTime: (date: Date) => string
  notes: Annotation[]
  annotations: ChartAnnotations
  onClose: () => void
}) {
  const [adding, setAdding] = useState(notes.length === 0)
  const empty = notes.length === 0 && !adding
  // It closes with its last note, and shows that one until it has faded out.
  const [shown, setShown] = useState(notes)
  if (!empty && shown !== notes) setShown(notes)
  useEffect(() => {
    if (empty) onClose()
  })
  return (
    <div className="relative flex flex-col gap-2 text-xs">
      {/* Names the dialog. A label rather than a heading, so it keeps a label's weight. */}
      <PopoverTitle render={<p />} className="text-muted-foreground">
        {when}
      </PopoverTitle>
      {shown.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border">
          {shown.map(note => (
            <NoteItem key={note.id} note={note} formatTime={formatTime} annotations={annotations} />
          ))}
        </ul>
      ) : null}
      {annotations.canWrite &&
        (adding ? (
          <NoteForm
            initialText=""
            onSave={async text => {
              await annotations.create(start, text)
              setAdding(false)
            }}
            onCancel={notes.length > 0 ? () => setAdding(false) : onClose}
          />
        ) : (
          <Button variant="outline" size="xs" className="self-start" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add note
          </Button>
        ))}
    </div>
  )
}

// Whether the popover still shows this. It holds on to its content until it has faded out.
const isShowing = (element: Element | null) => Boolean(element?.closest('[data-open]'))

function NoteItem({
  note,
  formatTime,
  annotations,
}: {
  note: Annotation
  formatTime: (date: Date) => string
  annotations: ChartAnnotations
}) {
  const [editing, setEditing] = useState(false)
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rowRef = useRef<HTMLLIElement>(null)
  const burst = note.origin === Origin.BURST
  const verb = burst ? 'Dismiss' : 'Delete'

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await annotations.remove(note.id)
    } catch (err) {
      const message = `Couldn't ${verb.toLowerCase()} the note.`
      if (isShowing(rowRef.current)) setError(message)
      else toastRPCError(err, message)
      setBusy(false)
    }
  }

  if (editing && note.startTime) {
    const start = timestampDate(note.startTime)
    return (
      <li className="py-2 first:pt-0 last:pb-0">
        <NoteForm
          initialText={note.text}
          onSave={async text => {
            await annotations.update(note.id, start, text)
            setEditing(false)
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    )
  }

  return (
    <li ref={rowRef} className="flex gap-2 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 space-y-1">
        <NoteBody note={note} formatTime={formatTime} />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      {annotations.canWrite ? (
        // In the note's corner, or the popover's when it holds no other note.
        <div className="top-0 right-0 -mt-1 -mr-1 flex self-start text-muted-foreground in-[li:only-child]:absolute">
          {burst || armed ? null : (
            <Button variant="ghost" size="icon-xs" aria-label="Edit note" onClick={() => setEditing(true)}>
              <Pencil aria-hidden />
            </Button>
          )}
          <Button
            variant={armed ? 'destructive' : 'ghost'}
            size={armed ? 'xs' : 'icon-xs'}
            aria-label={armed ? undefined : `${verb} note`}
            disabled={busy}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
            onClick={() => (armed ? void remove() : setArmed(true))}
            onBlur={() => setArmed(false)}
            onMouseLeave={() => setArmed(false)}
          >
            {armed ? `${verb}?` : <Trash2 aria-hidden />}
          </Button>
        </div>
      ) : null}
    </li>
  )
}

function NoteForm({
  initialText,
  onSave,
  onCancel,
}: {
  initialText: string
  onSave: (text: string) => Promise<void>
  onCancel: () => void
}) {
  const [text, setText] = useState(initialText)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    textRef.current?.focus()
  }, [])
  const trimmed = text.trim()

  const save = async () => {
    if (!trimmed || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave(trimmed)
    } catch (err) {
      const message = "Couldn't save the note."
      if (isShowing(textRef.current)) setError(message)
      // The text went with the form, so the toast hands it back, for long enough to copy.
      else {
        const description = (
          <span className="whitespace-pre-wrap text-muted-foreground" data-pug-no-capture>
            {trimmed}
          </span>
        )
        toastRPCError(err, message, { description, duration: 15_000 })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
    >
      <Textarea
        ref={textRef}
        aria-label="Note"
        placeholder="What happened? Link the tweet, launch or campaign. Supports Markdown."
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void save()
          }
        }}
      />
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-1">
        <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="xs"
          disabled={!trimmed || busy}
          focusableWhenDisabled
          className="aria-disabled:opacity-50"
        >
          Save
        </Button>
      </div>
    </form>
  )
}
