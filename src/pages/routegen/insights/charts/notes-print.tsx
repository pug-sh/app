import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { memo, useDeferredValue, useMemo } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { printedNotesAtom } from '@/data/annotations.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { knownZone } from '@/lib/timezone'
import { cn } from '@/lib/utils'
import { LINK, NoteText } from './annotation-note'
import { NoteSummary } from './note-summary'
import { splitNote, withoutScheme } from './note-text'
import { PugNoteRows } from './pug-note-rows'
import { useCountShownNotes } from './use-note-usage'

// The notes of a page's charts, for paper alone, where nothing opens to show them. They have the numbers that their
// chips print. It is in the page all along: a print doesn't wait for an emoji that has yet to load.
export function NotesPrint() {
  // Hundreds take a tenth of a second to draw, in which the charts would stand still.
  const notes = useDeferredValue(useAtomValue(printedNotesAtom))
  const projectZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = useMemo(() => knownZone(projectZone), [projectZone])
  // Here, since every page with notes on its charts has this list once.
  useCountShownNotes(notes)
  if (notes.length === 0) return null
  return (
    <section className="mt-8 hidden print:block">
      <h2 className="mb-3 break-after-avoid text-lg tracking-tight">
        <Trans>Notes</Trans>
      </h2>
      <ol className="columns-2 gap-x-10 text-sm">
        {notes.map((note, i) => (
          <PrintedNote key={note.id} note={note} number={i + 1} timeZone={timeZone} />
        ))}
      </ol>
    </section>
  )
}

const PrintedNote = memo(function PrintedNote({
  note,
  number,
  timeZone,
}: {
  note: Annotation
  number: number
  timeZone: string
}) {
  const { body } = splitNote(note.text)
  return (
    <li className="flex break-inside-avoid pb-3">
      {/* Chrome puts a list's own number beside the mark, below the title's line. */}
      <span className="w-10 shrink-0 tabular-nums">{number}.</span>
      <div className="min-w-0">
        <NoteSummary note={note} timeZone={timeZone} />
        <div className="pl-8">
          <PugNoteRows note={note} timeZone={timeZone} />
          {body ? <NoteText text={body} /> : null}
          {/* With its address, and no icon of the site: every visit would ask for that. */}
          {note.uri ? (
            <a href={note.uri} className={cn(LINK, 'break-all')}>
              {withoutScheme(note.uri)}
            </a>
          ) : null}
        </div>
      </div>
    </li>
  )
})
