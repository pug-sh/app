import { timestampDate } from '@bufbuild/protobuf/wkt'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TwemojiText } from '@/components/twemoji-img'
import { categoryLabel } from '@/lib/note-categories'
import { isPugOrigin } from '@/lib/note-origin'
import { zoneOffsetMs } from '@/lib/timezone'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { NoteChip } from '../insights/charts/note-chip'
import { floorToMinute, MINUTE_MS } from '../insights/charts/note-ranges'
import { formatNoteWhen, noteAuthor, noteTitle } from '../insights/charts/note-text'

// Whether the reader's clock shows the project's time, so that a row needn't name the zone. By offset, since a browser
// can call the project's zone by another name.
const onReadersClock = ({ startTime }: Annotation, timeZone: string) => {
  if (!startTime) return true
  // To the minute, as an offset is: read off a clock without milliseconds, it would be out by the time's own.
  const start = floorToMinute(timestampDate(startTime))
  return zoneOffsetMs(timeZone, start) === -start.getTimezoneOffset() * MINUTE_MS
}

// A note in the page's lists, with a line of what it says. The whole row opens it.
export function NoteRow({
  annotations,
  note,
  title = noteTitle(note),
  line,
}: {
  annotations: ChartAnnotations
  note: Annotation
  title?: string
  line: string
}) {
  const { timeZone, pending, open } = annotations
  const when = formatNoteWhen(note, timeZone, undefined, { zone: !onReadersClock(note, timeZone) })
  const category = categoryLabel(note.category)
  // What a person wrote is no text of the app's, to be put in another language.
  const translate = isPugOrigin(note.origin) ? undefined : 'no'
  return (
    <li className="relative flex gap-2 border-b border-border/50 py-2.5 transition-colors hover:bg-muted/40">
      {/* The mark has room around its icon for a chart's rail. Here the icon lines up with the headings. */}
      <span className="-mx-1 -my-0.5 shrink-0">
        <NoteChip note={note} />
      </span>
      <div className="min-w-0">
        <button
          type="button"
          // Until the server has answered, there is no note to open.
          disabled={pending.includes(note)}
          translate={translate}
          className="block cursor-pointer text-left text-sm outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
          onClick={event => open([note.id], event.currentTarget)}
        >
          <span className="line-clamp-2 break-words">
            <TwemojiText>{title}</TwemojiText>
          </span>
        </button>
        {/* An element each: an edit changes them, and a translated page keeps text beside other text as it was. */}
        <p className="text-xs text-muted-foreground">
          <span>{when}</span> &middot; <span translate="no">{noteAuthor(note)}</span>
          {category ? (
            <>
              {' '}
              &middot; <span>{category}</span>
            </>
          ) : null}
        </p>
        {line ? (
          <p translate={translate} className="mt-1 line-clamp-2 text-xs text-pretty">
            {line}
          </p>
        ) : null}
      </div>
    </li>
  )
}
