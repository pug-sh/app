import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { Toolbar as ToolbarPrimitive } from '@base-ui/react/toolbar'
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { useAtomValue } from 'jotai'
import { Plus } from 'lucide-react'
import {
  type CSSProperties,
  memo,
  type ReactNode,
  type SyntheticEvent,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { Button } from '@/components/ui/button'
import { PopoverContent, PopoverTitle } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { TooltipContent } from '@/components/ui/tooltip'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { composite, contrast } from '@/lib/color/contrast'
import { nextZoneBucket } from '@/lib/timezone'
import { cn } from '@/lib/utils'
import { bucketNotes } from './annotation-buckets'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { useBucketLabel } from './date-labels'

// The height of the rail of hit cells along the top of the plot, in px.
const RAIL_HEIGHT = 14
// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500
const BLACK = { l: 0, c: 0, h: 0, alpha: 1 }
const WHITE = { l: 1, c: 0, h: 0, alpha: 1 }

type FormatTime = (d: Date) => string

const stop = (e: SyntheticEvent) => e.stopPropagation()

// React bubbles a portal's events up the component tree, so a pointer on the rail or in a popup
// would otherwise reach the chart's own handlers: moving its crosshair, or starting a drag
// selection.
const ISOLATED = {
  onMouseDown: stop,
  onMouseUp: stop,
  onMouseMove: stop,
  onTouchStart: stop,
  onTouchMove: stop,
  onTouchEnd: stop,
}

// Draws the notes of the nearest AnnotationsProvider on a time-series chart: a marker on each
// bucket that holds notes, a hover card, and on click a popover listing them. Renders nothing
// without a provider.
// granularity is the one the chart draws its buckets by.
export const AnnotationLayer = memo(function AnnotationLayer({
  bucketStarts,
  granularity,
}: {
  bucketStarts: Date[]
  granularity: Granularity
}) {
  const annotations = use(ChartAnnotationsContext)
  if (!annotations || bucketStarts.length === 0) return null
  return <Rail annotations={annotations} bucketStarts={bucketStarts} granularity={granularity} />
})

// The chart shell draws a child flagged this way after its interaction overlay and outside its
// reveal clip, as it does its own markers.
AnnotationLayer.displayName = 'AnnotationLayer'
Object.assign(AnnotationLayer, { __isPostOverlay: true })

function Rail({
  annotations,
  bucketStarts,
  granularity,
}: {
  annotations: ChartAnnotations
  bucketStarts: Date[]
  granularity: Granularity
}) {
  const { xScale, margin, innerWidth, innerHeight, containerRef } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const formatTime = useMemo(() => timeFormatter(timeZone), [timeZone])
  // A bucket is named as the chart's hover names it (a day as "May 2", not the midnight it starts at); a note
  // keeps its own moment, through formatTime.
  const bucketLabel = useBucketLabel() ?? formatTime
  // One popover and one hover card per chart, moved between its cells, rather than one per bucket. Each
  // carries its bucket's start, not its place: Base UI keeps a payload after its popup closes, and a place
  // names another bucket, or none, once the buckets change.
  const [handles] = useState(() => ({
    popover: PopoverPrimitive.createHandle<number>(),
    tooltip: TooltipPrimitive.createHandle<number>(),
  }))
  const [popoverOpen, setPopoverOpen] = useState(false)
  // The cell the open list hangs off, as Base UI names it when the list opens.
  const listCell = useRef<Element | undefined>(undefined)
  // A note goes on a bucket the chart draws, or on none. A page keeps its last result on screen while the next
  // one loads, so for a moment the notes can be another window's, and a note past the last bucket would land on it.
  const end = useMemo(() => {
    const next = nextZoneBucket(bucketStarts[bucketStarts.length - 1], granularity, timeZone)
    return next && next.getTime() < annotations.windowEnd.getTime() ? next : annotations.windowEnd
  }, [bucketStarts, granularity, timeZone, annotations.windowEnd])
  const buckets = useMemo(
    () => bucketNotes(bucketStarts, end, annotations.notes),
    [bucketStarts, end, annotations.notes],
  )
  const cells = useMemo(() => cellBounds(bucketStarts, xScale, innerWidth), [bucketStarts, xScale, innerWidth])
  const indexOf = useMemo(() => new Map(bucketStarts.map((d, i) => [d.getTime(), i])), [bucketStarts])
  const bucketAt = (start: number | undefined) => (start === undefined ? undefined : indexOf.get(start))

  // Base UI keeps a popover open when its trigger unmounts, and an open list turns off every hover card, so a
  // list whose cell leaves the page closes, as it does when the chart stops drawing its bucket. Any render can
  // take the cell away, so this runs after each one.
  useEffect(() => {
    if (listCell.current?.isConnected === false && handles.popover.isOpen) handles.popover.close()
  })

  if (!container || cells.length === 0) return null

  return createPortal(
    <>
      {cells.map((cell, i) =>
        buckets.has(i) ? (
          <div
            key={i}
            aria-hidden
            className="pointer-events-none absolute border-l border-dashed border-foreground/20"
            style={{
              left: margin.left + cell.x,
              top: margin.top + RAIL_HEIGHT,
              height: Math.max(0, innerHeight - RAIL_HEIGHT),
            }}
          />
        ) : null,
      )}
      <RailStrip style={{ left: margin.left, top: margin.top, width: innerWidth, height: RAIL_HEIGHT }}>
        {cells.map((cell, i) => {
          const notes = buckets.get(i)
          if (!notes && !annotations.canWrite) return null
          const start = bucketStarts[i].getTime()
          const when = bucketLabel(bucketStarts[i])
          // One element per bucket, keyed by its start, with notes or without: the open list hangs off
          // it, so swapping it for another, when a bucket's last note goes or the buckets around it
          // change, would leave the list in the page's corner or on another bucket. An empty bucket has
          // no hover card.
          return (
            <TooltipPrimitive.Trigger
              key={start}
              handle={handles.tooltip}
              payload={start}
              disabled={!notes}
              render={
                <ToolbarPrimitive.Button
                  render={<PopoverPrimitive.Trigger handle={handles.popover} payload={start} />}
                />
              }
              aria-label={
                notes ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}, ${when}` : `Add a note, ${when}`
              }
              className={CELL_CLASS}
              style={{ left: cell.left, width: cell.right - cell.left }}
            >
              {notes ? (
                <Marker notes={notes} left={cell.x - cell.left} />
              ) : (
                <Plus
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                  style={{ left: cell.x - cell.left }}
                />
              )}
            </TooltipPrimitive.Trigger>
          )
        })}
      </RailStrip>
      <PopoverPrimitive.Root
        handle={handles.popover}
        onOpenChange={(open, details) => {
          setPopoverOpen(open)
          listCell.current = open ? details.trigger : undefined
        }}
      >
        {({ payload }) => {
          const i = bucketAt(payload)
          if (i === undefined) return null
          return (
            <PopoverContent side="bottom" className="w-80" {...ISOLATED}>
              <BucketPanel
                key={payload}
                start={bucketStarts[i]}
                label={bucketLabel(bucketStarts[i])}
                notes={buckets.get(i) ?? []}
                annotations={annotations}
                formatTime={formatTime}
              />
            </PopoverContent>
          )
        }}
      </PopoverPrimitive.Root>
      <TooltipPrimitive.Root handle={handles.tooltip} disabled={popoverOpen}>
        {({ payload }) => {
          const i = bucketAt(payload)
          const notes = i === undefined ? undefined : buckets.get(i)
          if (!notes) return null
          return (
            // Takes no pointer, like the chart's own hover cards. It opens the moment the pointer reaches a
            // marker and slides up over the rail, so for its first frames its arrow covers the marker, where a
            // quick click would otherwise land. With no pointer it needs no ISOLATED either.
            <TooltipContent side="top" className="pointer-events-none flex-col items-start gap-2">
              {notes.map(note => (
                <div key={note.id} className="flex flex-col gap-0.5">
                  <NoteBody note={note} formatTime={formatTime} />
                </div>
              ))}
            </TooltipContent>
          )
        }}
      </TooltipPrimitive.Root>
    </>,
    container,
  )
}

const CELL_CLASS =
  'group absolute inset-y-0 cursor-pointer rounded-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50'

// The strip the cells sit in. The pointer is the rail's while over it: the chart's own tooltip
// hides rather than freezing at the last bucket the plot saw. The plot below keeps its pointer.
// It is one tab stop, and the arrow keys move along its cells: a stop on every bucket would put
// dozens in each chart's way, and a chart with no notes still has a cell to add the first.
function RailStrip({ style, children }: { style: CSSProperties; children: ReactNode }) {
  const { setTooltipData } = useChartHover()
  return (
    <ToolbarPrimitive.Root
      aria-label="Notes"
      className="absolute"
      style={style}
      {...ISOLATED}
      onMouseEnter={() => setTooltipData(null)}
      onMouseMove={e => {
        e.stopPropagation()
        setTooltipData(null)
      }}
    >
      {children}
    </ToolbarPrimitive.Root>
  )
}

// Each bucket's cell runs halfway to its neighbours, and to the plot's edge past the first and
// the last. Empty while the scale can't place a bucket.
function cellBounds(bucketStarts: Date[], xScale: (d: Date) => number, width: number) {
  const xs = bucketStarts.map(d => xScale(d))
  if (xs.some(x => !Number.isFinite(x))) return []
  return xs.map((x, i) => ({
    x,
    left: Math.max(0, i === 0 ? 0 : (xs[i - 1] + x) / 2),
    right: Math.min(width, i === xs.length - 1 ? width : (x + xs[i + 1]) / 2),
  }))
}

function Marker({ notes, left }: { notes: Annotation[]; left: number }) {
  const burstsOnly = notes.every(n => n.origin === Origin.BURST)
  // A theme sets the warning fill but no ink for it, so the count takes the one that reads better: black on Pug's.
  const { warning, background } = useAtomValue(compiledThemeAtom).tokens
  const fill = composite(warning, background)
  const inkOnWarning = contrast(BLACK, fill) >= contrast(WHITE, fill) ? 'text-black' : 'text-white'
  return (
    <span
      data-testid="annotation-marker"
      aria-hidden
      className={cn(
        'pointer-events-none absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ring-2 ring-background',
        notes.length > 1 ? 'h-3.5 min-w-3.5 px-1 text-xs leading-none font-medium tabular-nums' : 'size-2.5',
        burstsOnly ? `bg-warning ${inkOnWarning}` : 'bg-foreground text-background',
      )}
      style={{ left }}
    >
      {notes.length > 1 ? notes.length : null}
    </span>
  )
}

// A note's text, who wrote it and when, in the project's time zone.
function NoteBody({ note, formatTime }: { note: Annotation; formatTime: FormatTime }) {
  const burst = note.origin === Origin.BURST
  const author = burst ? 'pug' : note.authorDisplayName || 'Former member'
  const peak = note.burst?.setupPeakVisitorCount
  return (
    <>
      <p className="break-words whitespace-pre-wrap">{note.text}</p>
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <span>{author}</span>
        {note.startTime ? (
          <>
            <span aria-hidden className="size-0.5 rounded-full bg-current" />
            <span>{formatTime(timestampDate(note.startTime))}</span>
          </>
        ) : null}
      </p>
      {burst && peak !== undefined ? (
        <p className="text-muted-foreground">{`usually at most ${peak.toLocaleString('en-US')} from this setup in a half hour`}</p>
      ) : null}
    </>
  )
}

function BucketPanel({
  start,
  label,
  notes,
  annotations,
  formatTime,
}: {
  start: Date
  label: string
  notes: Annotation[]
  annotations: ChartAnnotations
  formatTime: FormatTime
}) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex flex-col gap-2 text-xs">
      {/* Names the dialog. A label rather than a heading, so it keeps a label's weight. */}
      <PopoverTitle render={<p />} className="text-muted-foreground">
        {label}
      </PopoverTitle>
      {notes.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border">
          {notes.map(note => (
            <NoteItem key={note.id} note={note} annotations={annotations} formatTime={formatTime} />
          ))}
        </ul>
      ) : null}
      {annotations.canWrite &&
        (adding ? (
          <NoteForm initialText="" onSave={text => annotations.create(start, text)} onClose={() => setAdding(false)} />
        ) : (
          <Button variant="outline" size="xs" className="self-start" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add note
          </Button>
        ))}
    </div>
  )
}

function NoteItem({
  note,
  annotations,
  formatTime,
}: {
  note: Annotation
  annotations: ChartAnnotations
  formatTime: FormatTime
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'confirmDelete'>('view')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const burst = note.origin === Origin.BURST

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await annotations.remove(note.id)
    } catch {
      setError(burst ? "Couldn't dismiss the note." : "Couldn't delete the note.")
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'edit' && note.startTime) {
    const start = timestampDate(note.startTime)
    return (
      <li className="py-2 first:pt-0 last:pb-0">
        <NoteForm
          initialText={note.text}
          onSave={text => annotations.update(note.id, start, text)}
          onClose={() => setMode('view')}
        />
      </li>
    )
  }

  return (
    <li className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
      <NoteBody note={note} formatTime={formatTime} />
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      {!annotations.canWrite ? null : mode === 'confirmDelete' ? (
        <div className="flex items-center gap-1">
          <span className="text-muted-foreground">Delete this note?</span>
          <Button variant="destructive" size="xs" disabled={busy} onClick={remove}>
            Delete
          </Button>
          <Button variant="ghost" size="xs" disabled={busy} onClick={() => setMode('view')}>
            Cancel
          </Button>
        </div>
      ) : burst ? (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" disabled={busy} onClick={remove}>
            Dismiss
          </Button>
        </div>
      ) : (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => setMode('edit')}>
            Edit
          </Button>
          <Button variant="ghost" size="xs" onClick={() => setMode('confirmDelete')}>
            Delete
          </Button>
        </div>
      )}
    </li>
  )
}

function NoteForm({
  initialText,
  onSave,
  onClose,
}: {
  initialText: string
  onSave: (text: string) => Promise<void>
  onClose: () => void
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
      onClose()
    } catch {
      setError("Couldn't save the note.")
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
        placeholder="What happened?"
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
        <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={!trimmed || busy}>
          Save
        </Button>
      </div>
    </form>
  )
}

const timeFormatter = (timeZone: string): FormatTime => {
  const format = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  })
  return d => format.format(d)
}
