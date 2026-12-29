import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import { type CSSProperties, use } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ganttSegmentStyle, ganttX } from '@/components/charts/gantt/gantt-css'
import { ganttFillStyle } from '@/components/charts/gantt/gantt-fill'
import { Button } from '@/components/ui/button'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { useNow } from '@/hooks/use-relative-time'
import { dateFormat } from '@/lib/intl'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { overflowText } from './annotation-layer'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { useCategoryColor } from './note-chip'
import { DAY_MS, noteShape, noteSpan } from './note-ranges'
import { formatNoteWhen, noteTitle, translateOf } from './note-text'

const TICKS = [0, 0.25, 0.5, 0.75, 1]
// oxlint-disable-next-line lingui/no-unlocalized-strings -- shared grid classes
const COLUMNS = 'grid grid-cols-[minmax(7rem,28%)_minmax(0,1fr)]'

export function NotesTimeline({ id, onClose }: { id: string; onClose: () => void }) {
  const annotations = use(ChartAnnotationsContext)
  const now = new Date(useNow())
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className={cn('@container mt-4 rounded-lg p-4 focus:outline-none print:hidden', TILE_SURFACE)}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="font-heading text-sm">
          <Trans>Notes timeline</Trans>
        </h2>
        <Button variant="ghost" size="icon-xs" aria-label={t`Close`} onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      {annotations && <TimelineBody annotations={annotations} now={now} />}
    </section>
  )
}

function TimelineBody({ annotations, now }: { annotations: ChartAnnotations; now: Date }) {
  const { failed, loading, notes, pending, prefs, range, timeZone } = annotations
  const setPrefs = useSetAtom(activeNotesPrefsAtom)
  const from = +range.from
  const to = +range.to
  const span = (to - from) / DAY_MS
  const rows = notes.flatMap<TimelineItem>(note => {
    if (!note.startTime || pending.includes(note)) return []
    const shape = noteShape(note)
    const { start, end, inclusive } = noteSpan(note, now)
    const first = +start
    const last = +end + Number(inclusive)
    if (first >= to || (shape === 'point' ? first < from : last <= from)) return []
    return [{ note, shape, start: (Math.max(first, from) - from) / DAY_MS, end: (Math.min(last, to) - from) / DAY_MS }]
  })
  const filtered = prefs.categories.length > 0 || prefs.origins.length > 0
  if (!prefs.on) {
    return (
      <Button variant="outline" size="sm" onClick={() => setPrefs({ on: true })}>
        {t({ message: 'Show notes', context: 'one press, not a setting' })}
      </Button>
    )
  }
  if (loading)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        <Trans>Loading notes</Trans>
      </p>
    )
  if (failed)
    return (
      <p role="status" className="text-sm text-negative">
        <Trans>Notes unavailable</Trans>
      </p>
    )
  if (!annotations.overflow && (rows.length === 0 || span <= 0)) {
    return (
      <p className="text-sm text-muted-foreground">
        {filtered ? t`No notes match these filters.` : t`No notes in this period.`}
      </p>
    )
  }

  const dayFormat = dateFormat({ timeZone, month: 'short', day: 'numeric', ...(span >= 365 && { year: 'numeric' }) })
  const crossesDay = dayFormat.format(from) !== dayFormat.format(to)
  const tickFormat =
    span >= 4
      ? dayFormat
      : dateFormat({
          timeZone,
          ...(crossesDay && { month: 'short', day: 'numeric' }),
          hour: 'numeric',
          minute: '2-digit',
        })
  return (
    <>
      {annotations.overflow && <p className="mb-2 text-xs text-muted-foreground">{overflowText()}</p>}
      {rows.length > 0 && span > 0 && (
        <div className="relative max-h-96 overflow-auto rounded-md border">
          <div
            className={cn(
              COLUMNS,
              'sticky top-0 z-10 items-center rounded-t-md border-b bg-card text-xs text-muted-foreground',
            )}
          >
            <span className="px-3 py-2 font-medium">
              <Trans>Note</Trans>
            </span>
            <div className="relative mr-2 h-8">
              {TICKS.map((tick, index) => (
                <span
                  key={tick}
                  className={cn(
                    'absolute top-1/2 -translate-y-1/2 whitespace-nowrap tabular-nums',
                    (span < 4 && crossesDay ? index > 0 && index < 4 : index % 2 === 1) && 'hidden @2xl:block',
                    index === 0 ? 'pl-1' : index === TICKS.length - 1 ? '-translate-x-full pr-1' : '-translate-x-1/2',
                  )}
                  style={{ left: `${tick * 100}%` }}
                >
                  {tickFormat.format(from + tick * (to - from))}
                </span>
              ))}
            </div>
          </div>
          <ul className="divide-y" style={{ '--gantt-t0': 0, '--gantt-t1': span } as CSSProperties}>
            {rows.map(row => (
              <TimelineRow key={row.note.id} {...row} now={now} timeZone={timeZone} open={annotations.open} />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

interface TimelineItem {
  note: Annotation
  shape: ReturnType<typeof noteShape>
  start: number
  end: number
}

function TimelineRow({
  note,
  shape,
  start,
  end,
  now,
  timeZone,
  open,
}: TimelineItem & { now: Date; timeZone: string; open: ChartAnnotations['open'] }) {
  const color = useCategoryColor(note.category)
  const title = noteTitle(note) || t`Note`
  const when = formatNoteWhen(note, timeZone, now)
  const point = shape === 'point'
  const fill =
    shape === 'ongoing'
      ? ganttFillStyle({
          gradient: { from: color, to: `color-mix(in oklab, ${color} 28%, transparent)` },
          stroke: color,
          strokeStyle: 'dashed',
        })
      : ganttFillStyle({ color })
  return (
    <li>
      <button
        type="button"
        className={cn(
          COLUMNS,
          'group min-h-10 w-full cursor-pointer items-stretch text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
        )}
        onClick={event => open([note.id], event.currentTarget)}
      >
        <span className="flex min-w-0 flex-col justify-center gap-0.5 px-3 py-1.5">
          <span className="truncate text-xs font-medium" title={title} translate={translateOf(note)}>
            {title}
          </span>
          <span className="truncate text-xs text-muted-foreground tabular-nums" title={when}>
            {when}
          </span>
        </span>
        <span aria-hidden className="relative mr-2 min-w-0 overflow-hidden">
          {TICKS.slice(1, -1).map(tick => (
            <span
              key={tick}
              className="absolute inset-y-0 border-l border-border/60"
              style={{ left: `${tick * 100}%` }}
            />
          ))}
          <span
            className={cn(
              'absolute top-1/2 -translate-y-1/2 group-hover:brightness-110',
              point ? 'size-2.5 -translate-x-1/2 rotate-45 rounded-[2px]' : 'h-3.5 min-w-0.5 rounded-sm',
            )}
            style={{
              ...fill,
              ...(point
                ? { left: `clamp(6px, ${ganttX(start)}, calc(100% - 6px))` }
                : ganttSegmentStyle(start, end, 0)),
            }}
          />
        </span>
      </button>
    </li>
  )
}
