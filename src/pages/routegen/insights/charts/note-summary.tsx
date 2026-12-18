import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { cn } from '@/lib/utils'
import { NoteChip } from './note-chip'
import { formatNoteWhen, noteAuthor, noteTitle } from './note-text'

// A note in a list: its mark, title, time and author. In spans, since a list's button can hold nothing bigger. plain as
// NoteChip takes it.
export const NoteSummary = ({
  note,
  plain,
  timeZone,
  titleClassName,
}: {
  note: Annotation
  plain?: boolean
  timeZone: string
  titleClassName?: string
}) => (
  <span className="flex gap-2">
    <NoteChip note={note} plain={plain} />
    <span className="min-w-0">
      <span className={cn('block break-words', titleClassName)}>{noteTitle(note.text)}</span>
      <span className="block text-muted-foreground">
        {formatNoteWhen(note, timeZone)} &middot; {noteAuthor(note)}
      </span>
    </span>
  </span>
)
