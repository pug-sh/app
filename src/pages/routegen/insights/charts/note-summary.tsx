import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { DomainFavicon, NoFavicon } from '@/components/domain-favicon'
import { TwemojiText } from '@/components/twemoji-img'
import { categoryLabel } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { LINK } from './annotation-note'
import { NoteChip } from './note-chip'
import { formatNoteWhen, iconSite, noteByline, noteTitle, siteOf, translateOf } from './note-text'

// A note in a list: its mark, title, time, author and category. In spans, since a list's button can hold nothing
// bigger.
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
        <span translate={translateOf(note)} className={cn('block break-words', titleClassName)}>
          <TwemojiText>{noteTitle(note)}</TwemojiText>
        </span>
        <span className="block break-words text-muted-foreground">
          <span>{formatNoteWhen(note, timeZone)}</span> · <span translate="no">{noteByline(note)}</span>
          {category ? (
            <>
              {' '}
              · <span>{category}</span>
            </>
          ) : null}
        </span>
      </span>
    </span>
  )
}

// The site a note links to. Nothing for a note without a link.
export const NoteSite = ({ uri, uriSetByClient }: Pick<Annotation, 'uri' | 'uriSetByClient'>) => {
  const site = siteOf(uri)
  const icon = iconSite({ uri, uriSetByClient })
  return site ? (
    <a
      href={uri}
      title={uri}
      target="_blank"
      rel="noreferrer"
      className={cn(LINK, 'flex h-6 min-w-0 items-center gap-1.5 self-start')}
    >
      {icon ? <DomainFavicon domain={icon} size={14} /> : <NoFavicon size={14} />}
      <span className="truncate">{site}</span>
    </a>
  ) : null
}
