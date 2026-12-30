import { timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import { type CSSProperties, use, useMemo } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ParentSize } from '@/components/charts/chart-parent-size'
import { ganttSegmentStyle, ganttX } from '@/components/charts/gantt/gantt-css'
import { ganttFillStyle } from '@/components/charts/gantt/gantt-fill'
import { Button } from '@/components/ui/button'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { useNow } from '@/hooks/use-relative-time'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { fillBucketGrid } from '../helpers'
import { overflowText } from './annotation-layer'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { centredAt } from './date-labels'
import { axisLabelWidth, formatAxisDate, pickAxisTicks, spansMultipleDays } from './helpers'
import { useCategoryColor } from './note-chip'
import { DAY_MS, noteShape, noteSpan } from './note-ranges'
import { formatNoteWhen, noteTitle, translateOf } from './note-text'

// The most dates over the plot, as on the chart's own axis.
const MAX_DATES = 5
// oxlint-disable-next-line lingui/no-unlocalized-strings -- shared grid classes
const COLUMNS = 'grid grid-cols-[minmax(7rem,28%)_minmax(0,1fr)]'

const startMs = ({ startTime }: Annotation) => (startTime ? timestampMs(startTime) : 0)

interface TimelineDate {
  label: string
  // How far into the window it starts, from 0 to 1.
  at: number
}

// Some of the chart's buckets, evenly spaced: each at its start, and named as on the chart's axis. Hours over several
// days go by the day, since a phone has no room for a day and a time twice.
const datesOf = ({ firstBucket, granularity = Granularity.DAY, range, timeZone }: ChartAnnotations): TimelineDate[] => {
  const from = +firstBucket
  const to = +range.to
  const severalDays = Math.round((to - from) / DAY_MS) > 1
  const by = granularity === Granularity.HOUR && severalDays ? Granularity.DAY : granularity
  const starts = fillBucketGrid([from], by, timeZone, to).map(ms => new Date(ms))
  const withDay = spansMultipleDays(starts, timeZone)
  const stride = Math.ceil(starts.length / MAX_DATES)
  return starts
    .filter((_, i) => i % stride === 0)
    .map(start => ({ label: formatAxisDate(start, by, timeZone, withDay), at: (+start - from) / (to - from) }))
}

export function NotesTimeline({ id, onClose }: { id: string; onClose: () => void }) {
  const annotations = use(ChartAnnotationsContext)
  const now = new Date(useNow())
  return (
    <section
      id={id}
      tabIndex={-1}
      // Where the focus goes on to once a note opened from here is deleted: another row, or the close button.
      data-note-buttons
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
  const { failed, firstBucket, loading, muted, notes, pending, prefs, range, timeZone } = annotations
  const setPrefs = useSetAtom(activeNotesPrefsAtom)
  const dates = useMemo(() => datesOf(annotations), [annotations])
  const from = +firstBucket
  const to = +range.to
  const span = (to - from) / DAY_MS
  // A note that was just saved comes last in them, until they are read again.
  const inOrder = [...notes].sort((a, b) => startMs(a) - startMs(b))
  const rows = inOrder.flatMap<TimelineItem>(note => {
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
      <Button
        variant="outline"
        size="sm"
        onClick={event => {
          // Before the button goes, which would leave the keyboard nowhere.
          event.currentTarget.closest('section')?.focus()
          setPrefs({ on: true })
        }}
      >
        {t({ message: 'Show notes', context: 'one press, not a setting' })}
      </Button>
    )
  }
  // Rows stay while their notes are read again, as they are after every write.
  if (loading && rows.length === 0)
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

  return (
    <>
      {annotations.overflow && <p className="mb-2 text-xs text-muted-foreground">{overflowText()}</p>}
      {rows.length > 0 && span > 0 && (
        // Isolated, or its head would lie over the page's toolbar. The padding keeps a focused row out from under it.
        <div className="relative isolate max-h-96 scroll-pt-9 overflow-auto rounded-md border">
          <div
            className={cn(
              COLUMNS,
              'sticky top-0 z-10 items-center rounded-t-md border-b bg-background text-xs text-muted-foreground',
            )}
          >
            <span className="px-3 py-2 font-medium">
              <Trans>Note</Trans>
            </span>
            <div className="mr-2 h-8">
              <ParentSize debounceTime={0}>{({ width }) => <Dates dates={dates} width={width} />}</ParentSize>
            </div>
          </div>
          <ul className="divide-y" style={{ '--gantt-t0': 0, '--gantt-t1': span } as CSSProperties}>
            {rows.map(row => (
              <TimelineRow
                key={row.note.id}
                {...row}
                dates={dates}
                muted={muted.has(row.note.id)}
                now={now}
                timeZone={timeZone}
                open={annotations.open}
              />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

// As many of the dates as fit, each over its line, or as near to it as keeps it inside the plot.
function Dates({ dates, width }: { dates: TimelineDate[]; width: number }) {
  const labels = dates.map(({ label }) => label)
  const half = Math.max(0, ...labels.map(axisLabelWidth)) / 2
  const xs = dates.map(({ at }) => Math.min(Math.max(at * width, half), width - half))
  return pickAxisTicks(labels, xs, MAX_DATES).map(index => (
    <span
      key={index}
      className="absolute inset-y-0 flex items-center whitespace-nowrap tabular-nums"
      style={centredAt(dates[index].at * width, width)}
    >
      {labels[index]}
    </span>
  ))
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
  dates,
  muted,
  now,
  timeZone,
  open,
}: TimelineItem & {
  dates: TimelineDate[]
  muted: boolean
  now: Date
  timeZone: string
  open: ChartAnnotations['open']
}) {
  const color = useCategoryColor(note.category, muted)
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
          {dates.slice(1).map(({ at }) => (
            <span key={at} className="absolute inset-y-0 border-l border-border/60" style={{ left: `${at * 100}%` }} />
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
                : // One that starts where the plot ends is still in it.
                  { ...ganttSegmentStyle(start, end, 0), left: `min(${ganttX(start)}, calc(100% - 2px))` }),
            }}
          />
        </span>
      </button>
    </li>
  )
}
