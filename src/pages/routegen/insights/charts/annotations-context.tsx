import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { type Atom, atom, useAtomValue, useSetAtom, useStore, type WritableAtom } from 'jotai'
import { unwrap } from 'jotai/utils'
import { createContext, type ReactNode, use, useId, useMemo, useState } from 'react'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { canAtom } from '@/auth/permissions'
import {
  type AnnotationWindow,
  annotationsAtom,
  createAnnotationAtom,
  deleteAnnotationAtom,
  type NoteDraft,
  type NoteField,
  updateAnnotationAtom,
  type WindowNotes,
} from '@/data/annotations.atoms'
import { activeProjectAtom, activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { toastRPCError } from '@/lib/rpc-error'
import { floorToZoneBucket } from '@/lib/timezone'
import { NotesDrawer } from './notes-drawer'
import { openNotesAtom } from './notes-drawer-state'
import { RAIL_HEIGHT } from './rail-layout'
import { useNoteLink } from './use-note-link'

// What a page's time-series charts draw their notes from.
export interface ChartAnnotations {
  // Whose these are, in the page's notes drawer: a provider's, in one project.
  owner: string
  // The notes read, with the ones just saved here, which the read has yet to hold. Past what a read takes, the read
  // ones are the earliest, by start time.
  notes: Annotation[]
  // The notes the server has yet to answer for. It gives a note its id, so nobody can open one before that.
  pending: Annotation[]
  // What names a note for as long as it is drawn: its id, or for one saved here the id it had until the server answered.
  keyOf(note: Annotation): string
  // Whether the window holds more notes than a read takes. Its charts then say the later ones are left out.
  overflow: boolean
  // What the charts were given to draw. The notes are read from the start of its first bucket, and one at or after its
  // end goes on none.
  range: { from: Date; to: Date }
  // The buckets they draw, which a link to one of the notes names, so the page it opens reads them from the same start.
  granularity: Granularity | undefined
  // The project's, which its notes' times are told in.
  timeZone: string
  // Whether the person may add, change and remove notes; a viewer may only read them.
  canWrite: boolean
  // Open the drawer on notes, by id, or to write one. from is what was pressed for it, which gets the focus back.
  open(ids: string[], from: HTMLElement): void
  compose(draft: NoteDraft, from: HTMLElement): void
  // Each write ends once the notes are read again, so whatever waits for one finds its change in them.
  create(draft: NoteDraft): Promise<void>
  // Replaces the fields of the note it names with the draft's.
  update(note: Annotation, draft: NoteDraft, fields: NoteField[]): Promise<void>
  remove(note: Annotation): Promise<void>
}

// Null outside an AnnotationsProvider, where charts draw no notes: the usage page and shared
// dashboard links have none to draw.
export const ChartAnnotationsContext = createContext<ChartAnnotations | null>(null)

// The room a chart keeps for notes under its plot, whether or not there are any yet, so nothing moves when they come.
export const useNotesRail = () => (use(ChartAnnotationsContext) ? RAIL_HEIGHT : 0)

const NO_NOTES: Annotation[] = []
const NO_KEYS: ReadonlyMap<string, string> = new Map()
const NO_WINDOW: WindowNotes = { notes: NO_NOTES, overflow: false }
// What a provider reads with no project or no window: nothing, and never loading.
const NOTHING = atom(undefined)

// A note saved from a provider's charts, as written until the server answers with its own. key is the id it has until
// then.
interface SavedNote {
  key: string
  projectId: string
  note: Annotation
}

let saves = 0

const writtenNote = (key: string, { start, ...written }: NoteDraft) =>
  create(AnnotationSchema, {
    ...written,
    id: key,
    origin: Origin.PERSON,
    authorDisplayName: 'You',
    startTime: timestampFromDate(start),
    createTime: timestampFromDate(new Date()),
  })

type ShownNotes = WritableAtom<Promise<WindowNotes | null>, [], void>

// Each window's atom, while a chart draws it. Not an atomFamily: a chart that StrictMode mounts again puts its window
// back here, which a family can't take.
const windows = new Map<string, ShownNotes>()
const windowKey = ({ projectId, fromMs, toMs }: AnnotationWindow) => `${projectId} ${fromMs} ${toMs}`

// Drops a window, if it is still shown's: a failed read may already have, and a chart joining since may have made the
// window another, which it still draws.
const retire = (w: AnnotationWindow, shown: ShownNotes) => {
  const key = windowKey(w)
  if (windows.get(key) !== shown) return
  windows.delete(key)
  annotationsAtom.remove(w)
}

// A window's notes as its charts take them, and null when they fail to load. One per window, as the read is, so the
// charts over a window share its failure too: one toast, not one a chart.
const shownNotesAtom = (w: AnnotationWindow): ShownNotes => {
  const key = windowKey(w)
  const found = windows.get(key)
  if (found) return found
  const read = annotationsAtom(w)
  const shown: ShownNotes = atom(
    async get => {
      try {
        return await get(read)
      } catch (err) {
        toastRPCError(err, "Couldn't load the chart's notes.")
        // The charts drawing it keep the failure; a chart that joins the window later reads it again.
        retire(w, shown)
        return null
      }
    },
    // Writable only because jotai calls onMount on no other atom.
    () => {},
  )
  // A window goes with the last chart that draws it. A live window ends at the minute its page opened, so each visit
  // would leave one behind for as long as the tab is open. Mounted again, as StrictMode mounts each chart twice, it is
  // the window's again, so a chart joining later shares its read.
  shown.onMount = () => {
    windows.set(key, shown)
    return () => retire(w, shown)
  }
  windows.set(key, shown)
  return shown
}

// Ends once the notes as of the last write are read. Every write starts a read of its own, and one still under way for
// the write before it then lands without being drawn.
const reread = async (store: ReturnType<typeof useStore>, settled: Atom<unknown>) => {
  const read = store.get(settled)
  await read
  if (store.get(settled) !== read) await reread(store, settled)
}

// Reads the active project's notes over the window its charts draw, once for every chart inside it.
// Providers over the same window share one fetch, so a dashboard's tiles, each with a provider of its
// own, read a window once; a write fetches them all again. With no range the charts draw no notes. The provider
// keeps one shape either way, so a range that comes or goes never mounts its charts again.
export function AnnotationsProvider({
  range,
  granularity,
  children,
}: {
  range: { from: Date; to: Date } | undefined
  // The granularity its charts draw. A chart starts at range.from floored to a whole bucket, and so do
  // the notes, or a note on the first bucket would sit before the window. Not alignRangeStart: at its cap a
  // query keeps the raw start, and the chart still draws the whole first bucket.
  granularity: Granularity | undefined
  children: ReactNode
}) {
  const projectId = useAtomValue(activeProjectAtom)?.id
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const fromMs =
    range && (granularity === undefined ? range.from : floorToZoneBucket(range.from, granularity, timeZone)).getTime()
  const toMs = range?.to.getTime()
  const givenMs = range?.from.getTime()

  const settled = useMemo(
    () =>
      !projectId || fromMs === undefined || toMs === undefined ? NOTHING : shownNotesAtom({ projectId, fromMs, toMs }),
    [projectId, fromMs, toMs],
  )
  // Undefined until the window's notes load, and null when they fail to: a chart never suspends, or
  // fails, on its notes.
  const read = useAtomValue(unwrap(settled))
  // A failed read draws no notes, as a failed first read does. Keeping the last ones would leave what a
  // write just changed on the chart as it was.
  const loaded = read === null ? NO_WINDOW : read

  // A window that moved, as when another range is picked, loads its notes while the charts keep
  // drawing the project's last ones; dropping them would make every marker blink. React's
  // "storing information from previous renders": set during render, guarded so it settles.
  const [shown, setShown] = useState({ projectId, held: NO_WINDOW })
  if (loaded && (shown.projectId !== projectId || shown.held !== loaded)) {
    setShown({ projectId, held: loaded })
  }
  const { notes: readNotes, overflow } = shown.projectId === projectId ? shown.held : NO_WINDOW

  // A saved note is drawn at once, and from here until the notes are read again.
  const [saved, setSaved] = useState<SavedNote[]>([])
  // The key each note saved here had, by its id from the server.
  const [savedAs, setSavedAs] = useState<ReadonlyMap<string, string>>(NO_KEYS)
  const own = useMemo(() => saved.filter(entry => entry.projectId === projectId), [saved, projectId])
  const pending = useMemo(() => own.filter(({ key, note }) => note.id === key).map(({ note }) => note), [own])
  const notes = useMemo(() => {
    const unread = own.map(({ note }) => note).filter(({ id }) => !readNotes.some(note => note.id === id))
    return unread.length > 0 ? [...readNotes, ...unread] : readNotes
  }, [readNotes, own])

  const store = useStore()
  const owner = `${useId()} ${projectId}`
  const setOpenNotes = useSetAtom(openNotesAtom)
  const canWrite = useAtomValue(canAtom)('create', 'annotation')
  const createNote = useSetAtom(createAnnotationAtom)
  const updateNote = useSetAtom(updateAnnotationAtom)
  const deleteNote = useSetAtom(deleteAnnotationAtom)
  const value = useMemo<ChartAnnotations | null>(
    () =>
      !projectId || givenMs === undefined || toMs === undefined
        ? null
        : {
            owner,
            notes,
            pending,
            keyOf: note => savedAs.get(note.id) ?? note.id,
            overflow,
            range: { from: new Date(givenMs), to: new Date(toMs) },
            granularity,
            timeZone,
            canWrite,
            open: (ids, from) => setOpenNotes({ owner, ids, mode: 'read', from }),
            compose: (draft, from) => setOpenNotes({ owner, ids: [], mode: 'compose', draft, from }),
            create: async draft => {
              const key = `saved ${++saves}`
              setSaved(list => [...list, { key, projectId, note: writtenNote(key, draft) }])
              try {
                const note = await createNote(draft)
                if (note) {
                  setSaved(list => list.map(entry => (entry.key === key ? { ...entry, note } : entry)))
                  setSavedAs(keys => new Map(keys).set(note.id, key))
                }
                await reread(store, settled)
              } finally {
                setSaved(list => list.filter(entry => entry.key !== key))
              }
            },
            update: async (note, draft, fields) => {
              await updateNote(note, draft, fields)
              await reread(store, settled)
            },
            remove: async note => {
              await deleteNote(note)
              // Saved here, it is drawn until a read holds it, and the read after its save may land after this one.
              setSaved(list => list.filter(entry => entry.note.id !== note.id))
              await reread(store, settled)
            },
          },
    [
      owner,
      projectId,
      notes,
      pending,
      savedAs,
      overflow,
      givenMs,
      toMs,
      granularity,
      timeZone,
      canWrite,
      setOpenNotes,
      createNote,
      updateNote,
      deleteNote,
      store,
      settled,
    ],
  )

  useNoteLink(value?.owner, read)

  return (
    <ChartAnnotationsContext value={value}>
      {children}
      {value ? <NotesDrawer key={owner} annotations={value} /> : null}
    </ChartAnnotationsContext>
  )
}
