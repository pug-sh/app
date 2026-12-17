import { atom } from 'jotai'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { NoteDraft } from '@/data/annotations.atoms'
import { dropNoteParam } from '@/lib/note-link'

// What the notes drawer shows.
export interface OpenNotes {
  // The ChartAnnotations it was opened for, whose drawer alone shows it.
  owner: string
  // The notes it was opened on: a chip's, or none for a new note at a bucket without one.
  ids: string[]
  mode: 'read' | 'compose' | 'edit'
  // The one of ids opened in place, or the one being edited, as it was then.
  note?: Annotation
  // What is written so far, in a form.
  draft?: NoteDraft
  // Why the last write failed.
  error?: string
  // What was pressed to open it, which gets the focus back.
  from?: HTMLElement
}

// One for the page, so opening notes on one chart closes another's.
export const openNotesAtom = atom<OpenNotes | null>(null)

// For when the reader is done with it: the note the page's URL links to goes from there too, or a reload would open it
// again.
export const closeNotesAtom = atom(null, (_get, set) => {
  set(openNotesAtom, null)
  dropNoteParam()
})

// The same for one owner: null while the drawer is another's, so what is typed there renders no other chart's.
export const openNotesOfAtom = (owner: string) =>
  atom(get => {
    const open = get(openNotesAtom)
    return open?.owner === owner ? open : null
  })
