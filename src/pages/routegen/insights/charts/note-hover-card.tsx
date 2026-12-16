import type { ReactElement } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { NoteChip } from './note-chip'
import { formatNoteWhen, noteAuthor, noteTitle } from './note-text'
import { STACK_SHOWN } from './rail-layout'

// What a chip on the rail, its child, says under the pointer or the keyboard's focus: the title, time and author of its
// note, or of the top three of its stack. It holds nothing to act on, so passing over the rail does nothing. Under the
// chip, to leave the plot above it clear.
export function NoteHoverCard({
  notes,
  timeZone,
  children,
}: {
  notes: Annotation[]
  timeZone: string
  children: ReactElement
}) {
  const more = notes.length - STACK_SHOWN
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="bottom" className="block max-w-64 space-y-2 px-2.5 py-2" data-pug-no-capture>
        {notes.slice(0, STACK_SHOWN).map(note => (
          <div key={note.id} className="flex gap-2">
            <NoteChip note={note} />
            <div className="min-w-0">
              <p className={cn('break-words', notes.length > 1 ? 'truncate' : 'line-clamp-6')}>
                {noteTitle(note.text)}
              </p>
              <p className="text-muted-foreground">
                {formatNoteWhen(note, timeZone)} &middot; {noteAuthor(note)}
              </p>
            </div>
          </div>
        ))}
        {more > 0 ? <p className="text-muted-foreground">and {more} more</p> : null}
      </TooltipContent>
    </Tooltip>
  )
}
