import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { atom, useAtomValue } from 'jotai'
import { Pencil, Plus, StickyNote, StickyNotePlus, Trash2 } from 'lucide-react'
import { memo, type SyntheticEvent, use, useEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  type ChartStableContextValue,
  useChartHover,
  useChartPortalContainer,
  useChartStable,
} from '@/components/charts/chart-context'
import { isChartInteractionPhase } from '@/components/charts/chart-phase'
import { Button } from '@/components/ui/button'
import { PopoverContent, PopoverTitle } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { useBucketNotes } from './annotation-buckets'
import { linkedSite, NoteBody } from './annotation-note'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { COMPARE_KEY, edgeBucketHover, PAD_ROW_KEY } from './common'
import { type DateLabelFormatters, useDateLabels } from './date-labels'
import { siteIconAtom } from './site-icon'

// A marker's height, and its width while it holds one icon, in px.
const MARKER_SIZE = 24
// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500
// What a chart says in place of its notes when its window holds more than a read takes.
export const OVERFLOW_TEXT = 'Showing the earliest 1,000 notes: pick a shorter range for later ones'

const stop = (e: SyntheticEvent) => e.stopPropagation()

// React bubbles a portal's events up the component tree, so a pointer on a marker or in the popover
// would otherwise reach the chart's own handlers: moving its crosshair, or starting a drag
// selection. A mouseup still does, or a drag that ends here would never end for the chart.
const ISOLATED = {
  onMouseDown: stop,
  onMouseMove: stop,
  onTouchStart: stop,
  onTouchMove: stop,
  onTouchEnd: stop,
}

// Draws the notes of the nearest AnnotationsProvider on a time-series chart: a marker on the line at each
// bucket that holds notes and, for a member, one at the hovered bucket that adds a note. Clicking either
// opens a popover. Renders nothing without a provider.
export const AnnotationLayer = memo(function AnnotationLayer() {
  const annotations = use(ChartAnnotationsContext)
  const labels = useDateLabels()
  return annotations && labels ? <Markers annotations={annotations} labels={labels} /> : null
})

// The chart shell draws a child flagged this way after its interaction overlay and outside its
// reveal clip, as it does its own markers.
AnnotationLayer.displayName = 'AnnotationLayer'
Object.assign(AnnotationLayer, { __isPostOverlay: true })

const MARKER_CLASS =
  'absolute flex w-max cursor-pointer items-center justify-center gap-1 rounded-full border bg-background px-1 animate-in fade-in outline-none dark:border-foreground/15 focus-visible:ring-2 focus-visible:ring-ring/50'
// Above a marker that adds, so in a dense chart a note stays in reach as the pointer nears it.
const NOTED_CLASS = 'z-2 hover:z-3'
// Waits for the pointer to settle, so it doesn't flash along the line, and stays once a finger lifts. Until then
// it is see-through, not `invisible`, which would take it from the keyboard too.
const ADD_CLASS = cn(
  // Under the pointer it drops the delay, not the animation, which would play again once the pointer leaves.
  'z-1 text-muted-foreground delay-150 fill-mode-backwards hover:text-foreground hover:delay-0 focus-visible:delay-0 print:hidden',
  'opacity-0 focus-visible:opacity-100 data-hovered:opacity-100 data-popup-open:opacity-100 pointer-coarse:data-last:opacity-100',
  'pointer-events-none data-hovered:pointer-events-auto data-popup-open:pointer-events-auto pointer-coarse:data-last:pointer-events-auto',
)

function Markers({ annotations, labels }: { annotations: ChartAnnotations; labels: DateLabelFormatters }) {
  const stable = useChartStable()
  const { data, xAccessor, xScale, margin, width, height, innerHeight, containerRef, chartPhase } = stable
  const container = useChartPortalContainer(containerRef)
  const { tooltipData } = useChartHover()
  const buckets = useBucketNotes(labels)
  // One popover per chart, moved between its markers, rather than one per bucket.
  const [popover] = useState(() => PopoverPrimitive.createHandle<number>())
  // The marker the popover hangs off while it is open.
  const [openMarker, setOpenMarker] = useState<Element>()
  const pressedMarker = useRef<Element>(undefined)
  // Base UI keeps a popover open when its marker goes, as it does once the chart stops drawing its bucket.
  useEffect(() => {
    if (openMarker?.isConnected === false) popover.close()
  })

  const starts = data.filter(row => !row[PAD_ROW_KEY]).map(row => xAccessor(row).getTime())
  const hoveredRow = edgeBucketHover(tooltipData, stable)?.point
  const hovered = hoveredRow && xAccessor(hoveredRow).getTime()
  // The bucket last hovered, or moved to with the arrow keys.
  const [last, setLast] = useState(hovered)
  if (hovered !== undefined && hovered !== last) setLast(hovered)
  // Never nowhere, or the keyboard couldn't add a chart's first note.
  const addsAt = last !== undefined && starts.includes(last) ? last : starts.at(-1)

  // The chart reads its hover off its own plot, so a pointer on a marker is handed to it as one on the plot.
  const plotRef = useRef<SVGGElement>(null)
  const hoverPlot = (clientX: number) =>
    plotRef.current?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX }))
  const leavePlot = () =>
    plotRef.current?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: container }))

  if (!container || !isChartInteractionPhase(chartPhase)) return null

  // The arrow keys go along the buckets, since a tab stop on each would put dozens in a chart's way. A viewer has
  // only those that hold notes.
  const focusNext = (ms: number, step: number) => {
    const stops = annotations.canWrite ? starts : starts.filter(start => buckets.has(start))
    const next = stops[stops.indexOf(ms) + step]
    if (next === undefined) return
    flushSync(() => {
      leavePlot()
      setLast(next)
    })
    container.querySelector<HTMLElement>(`[data-bucket="${next}"]`)?.focus()
  }

  // `opened` is the bucket the popover last opened on. It keeps its marker, notes or not, because the popover hangs
  // off it until it has faded out. Markers with notes are placed first and the one at `held` next, so none of them
  // moves when the pointer brings up another.
  const markersFor = (opened: number | undefined, held: number | undefined) => {
    const markers = data.flatMap((row): Marker[] => {
      const start = xAccessor(row)
      const ms = start.getTime()
      const notes = buckets.get(ms)
      const adds = annotations.canWrite && (ms === addsAt || ms === opened)
      if (row[PAD_ROW_KEY] || !(notes || adds)) return []
      // The line can peak closer to the chart's top than half a marker.
      const top = Math.max(MARKER_SIZE / 2, margin.top + lineY(row, stable))
      return [{ ms, notes, left: margin.left + xScale(start), top, when: labels.tooltip(start) }]
    })
    const rank = ({ ms, notes }: Marker) => (notes ? 0 : ms === held ? 1 : 2)
    const placed: Marker[] = []
    for (const marker of markers.toSorted((a, b) => rank(a) - rank(b))) {
      marker.top = clearTop(marker, placed, height)
      placed.push(marker)
    }
    return markers
  }

  return (
    <g ref={plotRef}>
      {createPortal(
        <PopoverPrimitive.Root
          handle={popover}
          onOpenChange={(open, { trigger }) => setOpenMarker(open ? trigger : undefined)}
        >
          {({ payload }) => {
            const held = openMarker ? payload : addsAt
            const markers = markersFor(payload, held)
            return (
              <>
                {annotations.overflow ? (
                  // In the plot's bottom left corner, where the line is least often.
                  <p
                    className="pointer-events-none absolute -translate-y-full rounded-sm bg-background/80 px-1 text-xs text-muted-foreground"
                    style={{ left: margin.left + 4, top: margin.top + innerHeight - 4 }}
                  >
                    {OVERFLOW_TEXT}
                  </p>
                ) : null}
                {/* A toolbar, so a screen reader hands it the arrow keys. */}
                <div role="toolbar" aria-label="Notes">
                  {markers.map(({ ms, notes, left, top, when }) => (
                    <PopoverPrimitive.Trigger
                      key={ms}
                      payload={ms}
                      aria-label={
                        notes
                          ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}, ${when}`
                          : `Add a note, ${when}`
                      }
                      className={cn(MARKER_CLASS, notes ? NOTED_CLASS : ADD_CLASS)}
                      style={{
                        left,
                        top,
                        height: MARKER_SIZE,
                        minWidth: MARKER_SIZE,
                        // Centred on the line, but kept inside the chart, where a tile would cut a count off.
                        translate: `min(-50%, ${width - left}px - 100%) -50%`,
                      }}
                      data-bucket={ms}
                      data-hovered={ms === hovered || undefined}
                      data-last={ms === last || undefined}
                      {...ISOLATED}
                      onPointerMove={e => {
                        // A press keeps its bucket: a move to the next one would take the marker from under the click.
                        if (e.buttons !== 0 || openMarker) return
                        hoverPlot(notes ? container.getBoundingClientRect().left + left : e.clientX)
                      }}
                      onPointerDown={e => {
                        pressedMarker.current = e.currentTarget
                        // The chart draws its hover a frame late, so the last move could still take the marker away. A
                        // finger makes no such moves, and one that slides off sends no click to end the hover.
                        if (e.pointerType !== 'touch') hoverPlot(container.getBoundingClientRect().left + left)
                      }}
                      onClick={e => {
                        // A tap on the chart draws a marker under the finger, and the tap's own click lands on it. One from
                        // the keyboard or a screen reader has no press, and no pointer either.
                        const { pointerType } = e.nativeEvent as PointerEvent
                        if (pointerType && pressedMarker.current !== e.currentTarget) e.preventBaseUIHandler()
                        else leavePlot()
                        pressedMarker.current = undefined
                      }}
                      onKeyDown={e => {
                        const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                        if (step === 0) return
                        e.preventDefault()
                        focusNext(ms, step)
                      }}
                    >
                      <MarkerIcon notes={notes} />
                    </PopoverPrimitive.Trigger>
                  ))}
                </div>
                {payload === undefined ? null : (
                  <PopoverContent
                    side="bottom"
                    // Hidden, not dropped, once its marker is gone: Base UI never finishes closing a popup that isn't
                    // there, and would show it again when the bucket comes back.
                    className={cn(
                      'max-h-(--available-height) w-64 overflow-y-auto',
                      !markers.some(({ ms }) => ms === payload) && 'hidden',
                    )}
                    data-pug-no-capture
                    {...ISOLATED}
                    // To the chart the popover is still its plot, so its hover would stay on underneath.
                    onMouseEnter={leavePlot}
                  >
                    <BucketPanel
                      key={payload}
                      start={new Date(payload)}
                      labels={labels}
                      notes={buckets.get(payload) ?? []}
                      annotations={annotations}
                      onClose={() => popover.close()}
                    />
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

// Where the chart's line is at a row, in the plot's px: its highest series, or the top of its stacked bars. The
// comparison's dashed line is another period's, so it doesn't count.
const lineY = (row: Record<string, unknown>, { lines, yScale, composedStacked }: ChartStableContextValue) => {
  const values = lines.filter(line => line.dataKey !== COMPARE_KEY).map(line => Number(row[line.dataKey]))
  return yScale(composedStacked ? values.reduce((sum, value) => sum + value, 0) : Math.max(...values))
}

type Marker = { ms: number; notes: Annotation[] | undefined; left: number; top: number; when: string }

// A count beside the icon makes a marker wider.
const halfWidth = ({ notes }: Marker) => (notes && notes.length > 1 ? 20 : MARKER_SIZE / 2)

// Where a marker covers none of those placed: where it is, else above them, else below them once the chart's top is
// in the way. In a dense chart the line alone has no room for neighbours.
const clearTop = (marker: Marker, placed: Marker[], height: number) => {
  const near = placed.filter(other => Math.abs(other.left - marker.left) < halfWidth(other) + halfWidth(marker))
  const past = (step: number) =>
    near
      .toSorted((a, b) => (a.top - b.top) * step)
      .reduce((top, other) => (Math.abs(other.top - top) < MARKER_SIZE ? other.top + step : top), marker.top)
  const above = past(-MARKER_SIZE)
  if (above >= MARKER_SIZE / 2) return above
  const below = past(MARKER_SIZE)
  return below <= height - MARKER_SIZE / 2 ? below : marker.top
}

const NO_SITE = atom(null)

// A note, or the icon of the first site the notes link to.
function MarkerIcon({ notes }: { notes: Annotation[] | undefined }) {
  const site = notes?.map(note => linkedSite(note.text)).find(Boolean)
  const siteIcon = useAtomValue(site ? siteIconAtom(site) : NO_SITE)
  if (!notes) return <StickyNotePlus aria-hidden className="size-3.5" />
  return (
    <>
      {siteIcon ? (
        <img src={siteIcon} alt="" draggable={false} className="size-3.5 rounded-[3px] object-contain" />
      ) : (
        <StickyNote
          aria-hidden
          className={cn('size-3.5', notes.every(n => n.origin === Origin.BURST) && 'text-warning')}
        />
      )}
      {notes.length > 1 ? <span className="pr-0.5 text-xs tabular-nums">{notes.length}</span> : null}
    </>
  )
}

function BucketPanel({
  start,
  labels,
  notes,
  annotations,
  onClose,
}: {
  start: Date
  labels: DateLabelFormatters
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
        {labels.tooltip(start)}
      </PopoverTitle>
      {shown.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border">
          {shown.map(note => (
            <NoteItem
              key={note.id}
              note={note}
              formatTime={date => labels.within(date, start)}
              annotations={annotations}
            />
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
