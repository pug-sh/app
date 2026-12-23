import { type ReactElement, useRef } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NoteText } from './annotation-note'
import { NoteSummary } from './note-summary'
import { burstSentence } from './note-text'
import { STACK_SHOWN } from './rail-layout'

// What its child, which stands for notes on a chart, says under the pointer or the keyboard's focus: the title, time
// and author of its note, with a burst's sentence, or of the top three of its stack. It holds nothing to act on, so
// passing over the rail does nothing. Under the child, and at the pointer along one too long for that. open, when
// given, decides it: for a child that hands the pointer to what is drawn under it.
export function NoteHoverCard({
  notes,
  timeZone,
  side = 'bottom',
  followsPointer = false,
  open,
  onOpenChange,
  children,
}: {
  notes: Annotation[]
  timeZone: string
  side?: 'top' | 'bottom'
  followsPointer?: boolean
  open?: boolean
  onOpenChange?(open: boolean, close: () => void): void
  children: ReactElement
}) {
  const actions = useRef<{ close: () => void; unmount: () => void }>(null)
  const more = notes.length - STACK_SHOWN
  const sentence = notes.length === 1 ? burstSentence(notes[0]) : ''
  return (
    <Tooltip
      actionsRef={actions}
      open={open}
      trackCursorAxis={followsPointer ? 'x' : 'none'}
      onOpenChange={open => onOpenChange?.(open, () => actions.current?.close())}
    >
      <TooltipTrigger render={children} />
      <TooltipContent
        side={side}
        className="flex max-w-64 flex-col items-stretch gap-2 px-2.5 py-2"
        data-note-card
        data-pug-no-capture
      >
        {notes.slice(0, STACK_SHOWN).map(note => (
          <NoteSummary
            key={note.id}
            note={note}
            timeZone={timeZone}
            titleClassName={notes.length > 1 ? 'truncate' : 'line-clamp-6'}
          />
        ))}
        {sentence ? <NoteText text={sentence} className="pl-8" /> : null}
        {more > 0 ? <p className="text-muted-foreground">and {more} more</p> : null}
      </TooltipContent>
    </Tooltip>
  )
}
