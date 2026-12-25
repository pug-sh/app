import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { NoteDraft } from '@/data/annotations.atoms'
import { dropNoteParam, readNoteParam } from '@/lib/note-link'
import type { Span } from '../explain/explain-request'
import { STILL_RUNNING_AFTER_MS } from './note-ranges'

// What a note's numbers are about: a chart, and the days after the note.
export interface Compared {
  chart: InsightQuerySpec
  span: Span
}

// What the notes drawer shows.
export interface OpenNotes {
  // The ChartAnnotations it was opened for, whose drawer alone shows it.
  owner: string
  // The notes it was opened on: a chip's, or none for a new note at a bucket without one.
  ids: string[]
  mode: 'read' | 'compose' | 'edit'
  // The one of ids opened in place, or the one being edited, as it was then.
  note?: Annotation
  // What its numbers were about when "Why did this move?" was pressed under them, and the note they were of. The answer
  // shows in place of that note for as long as nobody changes it.
  explained?: Compared & Pick<Annotation, 'id' | 'etag'>
  // What is written so far, in a form, and what the form started out with.
  draft?: NoteDraft
  initial?: NoteDraft
  // Whether an edit was refused since someone else has changed the note. The next one replaces it as it is now.
  changed?: boolean
  // Why the last write failed.
  error?: string
  // What was pressed to open it, which gets the focus back.
  from?: HTMLElement
}

// A form that starts out with that draft.
export const formOf = (mode: 'compose' | 'edit', draft: NoteDraft) => ({ mode, draft, initial: draft, changed: false })

// One for the page, so opening notes on one chart closes another's.
export const openNotesAtom = atom<OpenNotes | null>(null)

// The buttons that open notes, of a chart's rail or a page's list.
export const noteButtons = (notes: Element | null) =>
  [...(notes?.querySelectorAll('button') ?? [])].filter(button => button.isConnected)

// Not a row that is still being saved, which is disabled, nor one that isn't shown: What worked has its rows as a table
// and as blocks, and hides one of the two.
const takesFocus = (button: HTMLButtonElement) => !button.disabled && button.checkVisibility?.() !== false

// The button among a chart's notes that is nearest a place along its rail, in px. The rows of a list are all as far
// along, so there it is the one now at index, or else the last before it.
export const nearestNoteButton = (notes: Element | null, left: number, index = 0) => {
  const distance = (button: HTMLElement) => Math.abs(button.offsetLeft - left)
  const buttons = noteButtons(notes)
  const inTurn = [...buttons.slice(index), ...buttons.slice(0, index).reverse()]
  return inTurn.sort((a, b) => distance(a) - distance(b)).find(takesFocus)
}

// For one of a page's lists with no other note: the first button of the lists after it, or else the last of those
// before it.
export const nextListButton = (lists: Element[], list: Element | null) => {
  const at = lists.findIndex(each => each === list)
  if (at === -1) return undefined
  const buttonsOf = (some: Element[]) => some.flatMap(each => noteButtons(each))
  return buttonsOf(lists.slice(at + 1)).find(takesFocus) ?? buttonsOf(lists.slice(0, at)).findLast(takesFocus)
}

// For when the reader is done with it: the note the page's URL links to goes from there too, or a reload would open it
// again. Done with another, the reader may still be waiting for that one to load.
export const closeNotesAtom = atom(null, (get, set) => {
  const linked = readNoteParam(window.location.search)
  if (linked && get(openNotesAtom)?.ids.includes(linked)) dropNoteParam()
  set(openNotesAtom, null)
})

// The same for one owner: null while the drawer is another's, so what is typed there renders no other chart's.
export const openNotesOfAtom = (owner: string) =>
  atom(get => {
    const open = get(openNotesAtom)
    return open?.owner === owner ? open : null
  })

// Per browser: when someone last said that an ongoing note still runs, by its id.
const storedKeptAtom = atomWithStorage<unknown>('pug:keptNotes', null, undefined, { getOnInit: true })

export const keptNotesAtom = atom(get => {
  const stored = get(storedKeptAtom)
  const entries = typeof stored === 'object' && stored !== null ? Object.entries(stored) : []
  return new Map(entries.filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
})

export const keepNoteAtom = atom(null, (get, set, { id }: Annotation) => {
  const now = Date.now()
  const others = [...get(keptNotesAtom)].filter(([, at]) => now - at < STILL_RUNNING_AFTER_MS)
  try {
    set(storedKeptAtom, Object.fromEntries([...others, [id, now]]))
  } catch {
    // Storage refused the write; the answer still holds for this session.
  }
})
