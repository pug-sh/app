import { atom, type Getter } from 'jotai'
import { atomFamily } from 'jotai-family'
import { trackFeature } from '@/analytics/pug'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { categoryLabel } from '@/lib/note-categories'
import { isPugOrigin } from '@/lib/note-origin'
import { storedPrefsAtom } from './stored-prefs'
import { activeProjectAtom } from './workspace.atoms'

// Which notes a person's charts draw in a project. An empty list leaves none out.
export interface NotesPrefs {
  on: boolean
  categories: Category[]
  origins: Origin[]
}

const readPrefs = (stored: unknown): NotesPrefs => {
  const { on, categories, origins } = (stored ?? {}) as Partial<Record<keyof NotesPrefs, unknown>>
  const isCategory = (value: unknown) => value === Category.UNSPECIFIED || Boolean(categoryLabel(value as Category))
  const isOrigin = (value: unknown) => value === Origin.PERSON || value === Origin.BURST
  return {
    on: on !== false,
    categories: Array.isArray(categories) ? categories.filter(isCategory) : [],
    origins: Array.isArray(origins) ? origins.filter(isOrigin) : [],
  }
}

const prefsAtom = atomFamily((whose: string) => storedPrefsAtom(`pug:notes:${whose}`, readPrefs))

// A person's in a project, in this browser: several can share one, each signed in to their own account.
export const notesPrefsAtom = (customerId: string, projectId: string) => prefsAtom(`${customerId}:${projectId}`)

const activeAtom = (get: Getter) => notesPrefsAtom(get(customerIdAtom) ?? '', get(activeProjectAtom)?.id ?? '')

// Those of the person signed in, in the project on screen.
export const activeNotesPrefsAtom = atom(
  get => get(activeAtom(get)),
  (get, set, changed: Partial<NotesPrefs>) => {
    const active = activeAtom(get)
    if (get(active).on && changed.on === false) trackFeature({ featureId: 'notes.hide', featureName: 'Hide notes' })
    set(active, changed)
  },
)

// Whether someone's settings show a note, going by what is known of it. Where they picked from the categories or the
// writers and the note's isn't known, it stays hidden. One whose category has no name in this build goes with those that
// have none, and one pug wrote with a burst, whose origin is what the "pug" option stores.
export const showsNote = (
  { category, origin }: Partial<Pick<Annotation, 'category' | 'origin'>>,
  { on, categories, origins }: NotesPrefs,
) => {
  const picks = <T>(list: T[], value: T | undefined) =>
    list.length === 0 || (value !== undefined && list.includes(value))
  return (
    on &&
    picks(categories, category && !categoryLabel(category) ? Category.UNSPECIFIED : category) &&
    picks(origins, origin !== undefined && isPugOrigin(origin) ? Origin.BURST : origin)
  )
}

// Those of notes that the charts draw.
export const filterNotes = (notes: Annotation[], prefs: NotesPrefs) => {
  const left = notes.filter(note => showsNote(note, prefs))
  return left.length === notes.length ? notes : left
}
