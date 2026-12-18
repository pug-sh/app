import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { DomainFavicon, NoFavicon } from '@/components/domain-favicon'
import { TwemojiText } from '@/components/twemoji-img'
import { categoryLabel } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { LINK } from './annotation-note'
import { NoteChip } from './note-chip'
import { formatNoteWhen, noteAuthor, noteTitle, publicSite, siteOf } from './note-text'

// A note in a list: its mark, title, time and author, and in words what its mark's color stands for. In spans, since a
// list's button can hold nothing bigger.
export function NoteSummary({
  note,
  timeZone,
  titleClassName,
}: {
  note: Annotation
  timeZone: string
  titleClassName?: string
}) {
  const category = categoryLabel(note.category)
  return (
    <span className="flex gap-2">
      <NoteChip note={note} />
      <span className="min-w-0">
        <span className={cn('block break-words', titleClassName)}>
          <TwemojiText>{noteTitle(note.text)}</TwemojiText>
        </span>
        <span className="block text-muted-foreground">
          {formatNoteWhen(note, timeZone)} &middot; {noteAuthor(note)}
          {category ? <> &middot; {category}</> : null}
        </span>
      </span>
    </span>
  )
}

// The site a note links to. Nothing for a note without a link.
export const NoteSite = ({ uri }: { uri: string }) => {
  const site = siteOf(uri)
  return site ? (
    <a
      href={uri}
      title={uri}
      target="_blank"
      rel="noreferrer"
      className={cn(LINK, 'flex h-6 min-w-0 items-center gap-1.5 self-start')}
    >
      {publicSite(site) ? <DomainFavicon domain={site} size={14} /> : <NoFavicon size={14} />}
      <span className="truncate">{site}</span>
    </a>
  ) : null
}
