import { type ReactElement, useRef } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NoteSummary } from './note-summary'
import { STACK_SHOWN } from './rail-layout'

// What a chip on the rail, its child, says under the pointer or the keyboard's focus: the title, time and author of its
// note, or of the top three of its stack. It holds nothing to act on, so passing over the rail does nothing. Under the
// chip, to leave the plot above it clear.
export function NoteHoverCard({
  notes,
  pending,
  timeZone,
  onOpenChange,
  children,
}: {
  notes: Annotation[]
  // The ones the server has yet to take.
  pending: Annotation[]
  timeZone: string
  onOpenChange(open: boolean, close: () => void): void
  children: ReactElement
}) {
  const actions = useRef<{ close: () => void; unmount: () => void }>(null)
  const more = notes.length - STACK_SHOWN
  return (
    <Tooltip actionsRef={actions} onOpenChange={open => onOpenChange(open, () => actions.current?.close())}>
      <TooltipTrigger render={children} />
      <TooltipContent
        side="bottom"
        className="flex max-w-64 flex-col items-stretch gap-2 px-2.5 py-2"
        data-pug-no-capture
      >
        {notes.slice(0, STACK_SHOWN).map(note => (
          <NoteSummary
            key={note.id}
            note={note}
            plain={pending.includes(note)}
            timeZone={timeZone}
            titleClassName={notes.length > 1 ? 'truncate' : 'line-clamp-6'}
          />
        ))}
        {more > 0 ? <p className="text-muted-foreground">and {more} more</p> : null}
      </TooltipContent>
    </Tooltip>
  )
}
