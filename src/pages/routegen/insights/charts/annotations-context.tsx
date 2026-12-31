import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { type Atom, atom, useAtomValue, useSetAtom, useStore, type WritableAtom } from 'jotai'
import { unwrap } from 'jotai/utils'
import { createContext, type ReactNode, useId, useMemo, useState } from 'react'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Granularity, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { canAtom } from '@/auth/permissions'
import {
  type AnnotationWindow,
  annotationsAtom,
  createAnnotationAtom,
  deleteAnnotationAtom,
  draftFields,
  endAnnotationAtom,
  type NoteDraft,
  type NoteField,
  type ReadNote,
  updateAnnotationAtom,
  type WindowNotes,
  windowKey,
} from '@/data/annotations.atoms'
import { activeNotesPrefsAtom, filterNotes, type NotesPrefs } from '@/data/notes-prefs.atoms'
import { activeProjectAtom, activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { sharesEventKind } from '@/lib/chart-query-label'
import { floorToZoneBucket, knownZone } from '@/lib/timezone'
import type { GivenFigure } from './chart-figure'
import { NotesDrawer } from './notes-drawer'
import { formOf, openNotesAtom } from './notes-drawer-state'
import { useNoteLink } from './use-note-link'
import { useCountOpenedNotes } from './use-note-usage'

// Why the charts don't show a note that was saved: their notes failed to load after it, it is at a time outside theirs,
// or the person's own settings hide it.
export type Unseen = 'unread' | 'elsewhere' | 'hidden'

// What a page's time-series charts draw their notes from.
export interface ChartAnnotations {
  // Whose these are, in the page's notes drawer: a provider's, in one project.
  owner: string
  // Which notes the person has the charts draw. Turned off, the charts draw none and have no room for them.
  prefs: NotesPrefs
  // The notes read, with the ones just saved here, which the read has yet to hold. Past what a read takes, the read
  // ones are the earliest, by start time.
  notes: Annotation[]
  // The notes the server has yet to answer for. It gives a note its id, so nobody can open one before that.
  pending: Annotation[]
  // What names a note for as long as it is drawn: its id, or for one saved here the id it had until the server answered.
  keyOf(note: Annotation): string
  // Whether the window holds more notes than a read takes. Its charts then say the later ones are left out.
  overflow: boolean
  // Whether the window's notes failed to load. The page's notes control says so, for all of its charts.
  failed: boolean
  // Whether the window has yet to answer. Until it does, the notes are the last window's, or none.
  loading: boolean
  // What the charts were given to draw. A note at or after its end goes on none.
  range: { from: Date; to: Date }
  // The query they draw, which a note written on them remembers, and the ids of the notes written on a chart of other
  // events, which they draw muted.
  chartQuery?: InsightQuerySpec
  muted: ReadonlySet<string>
  // What the page calls their figure and how it prints it, for what an opened note says of it.
  figure?: GivenFigure
  // The start of their first bucket, which can be before that. The notes are read from here.
  firstBucket: Date
  // The buckets they draw, which a link to one of the notes names, so the page it opens reads them from the same start.
  granularity: Granularity | undefined
  // The project's, which its notes' times are told in, or UTC for one the browser doesn't know.
  timeZone: string
  // Whether the person may add, change and remove notes; a viewer may only read them.
  canWrite: boolean
  // Narrows the page to a part of it, on a page that has a range to change.
  zoom?(range: { from: Date; to: Date }): void
  // Shows the funnel of one bucket, on a page that draws a funnel over time.
  showFunnel?(range: { from: Date; to: Date }): void
  // Open the drawer on notes, by id, or to write one, on this chart unless the draft names another. from is what was
  // pressed for it, which gets the focus back.
  open(ids: string[], from: HTMLElement): void
  compose(draft: NoteDraft, from?: HTMLElement): void
  // Each write ends once the notes are read again, so whatever waits for one finds its change in them, or the change of
  // someone else that it was refused for. The first two answer with why the charts don't show the note, if they don't.
  create(draft: NoteDraft): Promise<Unseen | undefined>
  // Replaces the fields of the note it names with the draft's.
  update(note: ReadNote, draft: NoteDraft, fields: NoteField[]): Promise<Unseen | undefined>
  // Ends an ongoing one.
  end(note: ReadNote, at: Date): Promise<void>
  remove(note: Annotation): Promise<void>
}

// Null outside an AnnotationsProvider, where charts draw no notes: the usage page and shared
// dashboard links have none to draw.
export const ChartAnnotationsContext = createContext<ChartAnnotations | null>(null)

const NO_NOTES: Annotation[] = []
const NO_KEYS: ReadonlyMap<string, string> = new Map()
const NO_WINDOW: WindowNotes = { notes: NO_NOTES, overflow: false }
// What a window's charts draw once its notes failed to load, until they do.
const FAILED: WindowNotes = { ...NO_WINDOW }
// What a provider reads with no project or no window: nothing, and never loading.
const NOTHING = atom(undefined)
// What a page that lists notes shows of them, whatever the person's charts leave out.
const EVERY_NOTE: NotesPrefs = { on: true, categories: [], origins: [] }

// A note saved from a provider's charts, as written until the server answers with its own. key is the id it has until
// then.
interface SavedNote {
  key: string
  projectId: string
  note: Annotation
}

let saves = 0

const writtenNote = (key: string, draft: NoteDraft) =>
  create(AnnotationSchema, {
    ...draftFields(draft),
    id: key,
    origin: Origin.PERSON,
    authorDisplayName: t`You`,
    createTime: timestampFromDate(new Date()),
  })

type ShownNotes = WritableAtom<Promise<WindowNotes | null>, [], void>

// Each window's atom, while a chart draws it. Not an atomFamily: a chart that StrictMode mounts again puts its window
// back here, which a family can't take.
const windows = new Map<string, ShownNotes>()

// Drops a window, if it is still shown's: a failed read may already have, and a chart joining since may have made the
// window another, which it still draws.
const retire = (w: AnnotationWindow, shown: ShownNotes) => {
  const key = windowKey(w)
  if (windows.get(key) !== shown) return
  windows.delete(key)
  annotationsAtom.remove(w)
}

// A window's notes as its charts take them, and null when they fail to load. One per window, as the read is, so the
// charts over a window share its failure too, and it knows when the last of its charts goes.
const shownNotesAtom = (w: AnnotationWindow): ShownNotes => {
  const key = windowKey(w)
  const found = windows.get(key)
  if (found) return found
  const read = annotationsAtom(w)
  const shown: ShownNotes = atom(
    async get => {
      try {
        return await get(read)
      } catch {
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

type Read = WindowNotes | null | undefined
type Store = ReturnType<typeof useStore>
type Settled = Atom<Read | Promise<Read>>

// The notes as of the last write, once they are read. Every write starts a read of its own, and one still under way for
// the write before it then lands without being drawn.
const reread = async (store: Store, settled: Settled): Promise<Read> => {
  const read = store.get(settled)
  const notes = await read
  return store.get(settled) === read ? notes : reread(store, settled)
}

// The same after a write, also where it fails: one refused for someone else's change has the notes read again too.
const readAfter = async (write: Promise<void>, store: Store, settled: Settled) => {
  let read: Read
  try {
    await write
  } finally {
    read = await reread(store, settled)
  }
  return read
}

// A note past the ones read of a window holding more: its charts say the later ones are left out themselves.
const whyUnseen = (read: Read, id: string, prefs: NotesPrefs): Unseen | undefined => {
  if (read === null) return 'unread'
  if (!read) return undefined
  const note = read.notes.find(each => each.id === id)
  if (!note) return read.overflow ? undefined : 'elsewhere'
  return filterNotes([note], prefs).length === 0 ? 'hidden' : undefined
}

// Reads the active project's notes over the window its charts draw, once for every chart inside it.
// Providers over the same window share one fetch, so a dashboard's tiles, each with a provider of its
// own, read a window once; a write fetches them all again. With no range the charts draw no notes. The provider
// keeps one shape either way, so a range that comes or goes never mounts its charts again.
export function AnnotationsProvider({
  range,
  granularity,
  chartQuery,
  figure,
  all = false,
  onZoom,
  onShowFunnel,
  children,
}: {
  range: { from: Date; to: Date } | undefined
  // The granularity its charts draw. A chart starts at range.from floored to a whole bucket, and so do
  // the notes, or a note on the first bucket would sit before the window. Not alignRangeStart: at its cap a
  // query keeps the raw start, and the chart still draws the whole first bucket.
  granularity: Granularity | undefined
  // What its charts were drawn from, as the server took it: it checks a note's chart as it does a query.
  chartQuery?: InsightQuerySpec
  // The name and format the page gives their figure, where the query's own aren't the ones on screen. Needs a stable
  // identity.
  figure?: GivenFigure
  // For a page that lists notes and has no charts: it gets every one in the range, whatever the person's own settings
  // leave out of their charts.
  all?: boolean
  // Sets the page's range, to one dragged across a chart.
  onZoom?: (range: { from: Date; to: Date }) => void
  // Turns a funnel over time into the funnel of one of its buckets.
  onShowFunnel?: (range: { from: Date; to: Date }) => void
  children: ReactNode
}) {
  const projectId = useAtomValue(activeProjectAtom)?.id
  const projectZone = useAtomValue(activeProjectTimezoneAtom)
  const timeZone = useMemo(() => knownZone(projectZone), [projectZone])
  const fromMs =
    range && (granularity === undefined ? range.from : floorToZoneBucket(range.from, granularity, timeZone)).getTime()
  const toMs = range?.to.getTime()
  const givenMs = range?.from.getTime()

  const settled = useMemo(
    () =>
      !projectId || fromMs === undefined || toMs === undefined
        ? NOTHING
        : shownNotesAtom({ projectId, fromMs, toMs, all }),
    [projectId, fromMs, toMs, all],
  )
  // Undefined until the window's notes load, and null when they fail to: a chart never suspends, or
  // fails, on its notes.
  const read = useAtomValue(unwrap(settled))
  // A failed read draws no notes, as a failed first read does. Keeping the last ones would leave what a
  // write just changed on the chart as it was.
  const loaded = read === null ? FAILED : read

  // A window that moved, as when another range is picked, loads its notes while the charts keep
  // drawing the project's last ones; dropping them would make every marker blink. React's
  // "storing information from previous renders": set during render, guarded so it settles.
  const [shown, setShown] = useState({ projectId, held: NO_WINDOW })
  if (loaded && (shown.projectId !== projectId || shown.held !== loaded)) {
    setShown({ projectId, held: loaded })
  }
  const held = shown.projectId === projectId ? shown.held : NO_WINDOW
  const { notes: readNotes, overflow } = held
  const failed = held === FAILED
  const loading = read === undefined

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
  const muted = useMemo(
    () => new Set(notes.filter(note => !sharesEventKind(note, chartQuery)).map(({ id }) => id)),
    [notes, chartQuery],
  )

  const store = useStore()
  const owner = `${useId()} ${projectId}`
  const setOpenNotes = useSetAtom(openNotesAtom)
  const canWrite = useAtomValue(canAtom)('create', 'annotation')
  const chartPrefs = useAtomValue(activeNotesPrefsAtom)
  const prefs = all ? EVERY_NOTE : chartPrefs
  const createNote = useSetAtom(createAnnotationAtom)
  const updateNote = useSetAtom(updateAnnotationAtom)
  const endNote = useSetAtom(endAnnotationAtom)
  const deleteNote = useSetAtom(deleteAnnotationAtom)
  const value = useMemo<ChartAnnotations | null>(
    () =>
      !projectId || fromMs === undefined || givenMs === undefined || toMs === undefined
        ? null
        : {
            owner,
            prefs,
            notes,
            pending,
            keyOf: note => savedAs.get(note.id) ?? note.id,
            overflow,
            failed,
            loading,
            range: { from: new Date(givenMs), to: new Date(toMs) },
            chartQuery,
            muted,
            figure,
            firstBucket: new Date(fromMs),
            granularity,
            timeZone,
            canWrite,
            zoom: onZoom,
            showFunnel: onShowFunnel,
            open: (ids, from) => setOpenNotes({ owner, ids, mode: 'read', from }),
            compose: (draft, from) =>
              setOpenNotes({ owner, ids: [], ...formOf('compose', { chartQuery, ...draft }), from }),
            create: async draft => {
              // oxlint-disable-next-line pug/no-bare-text -- a key
              const key = `saved ${++saves}`
              setSaved(list => [...list, { key, projectId, note: writtenNote(key, draft) }])
              try {
                const note = await createNote(draft)
                if (note) {
                  setSaved(list => list.map(entry => (entry.key === key ? { ...entry, note } : entry)))
                  setSavedAs(keys => new Map(keys).set(note.id, key))
                }
                const read = await reread(store, settled)
                return note && whyUnseen(read, note.id, all ? EVERY_NOTE : store.get(activeNotesPrefsAtom))
              } finally {
                setSaved(list => list.filter(entry => entry.key !== key))
              }
            },
            update: async (note, draft, fields) => {
              const read = await readAfter(updateNote(note, draft, fields), store, settled)
              return whyUnseen(read, note.id, all ? EVERY_NOTE : store.get(activeNotesPrefsAtom))
            },
            end: async (note, at) => {
              await readAfter(endNote(note, at), store, settled)
            },
            remove: async note => {
              const deleted = deleteNote(note).then(() => {
                // Saved here, it is drawn until a read holds it, and the read after its save may land after this one.
                setSaved(list => list.filter(entry => entry.note.id !== note.id))
              })
              await readAfter(deleted, store, settled)
            },
          },
    [
      owner,
      projectId,
      prefs,
      notes,
      pending,
      savedAs,
      overflow,
      failed,
      loading,
      all,
      fromMs,
      givenMs,
      toMs,
      chartQuery,
      muted,
      figure,
      granularity,
      timeZone,
      canWrite,
      onZoom,
      onShowFunnel,
      setOpenNotes,
      createNote,
      updateNote,
      endNote,
      deleteNote,
      store,
      settled,
    ],
  )

  // The drawer has every note, or a link couldn't open one that the charts leave out.
  const drawn = useMemo(
    () => value && { ...value, notes: filterNotes(value.notes, prefs), canWrite: value.canWrite && prefs.on },
    [value, prefs],
  )

  useNoteLink(value?.owner, read, settled)
  useCountOpenedNotes(owner, notes)

  return (
    <ChartAnnotationsContext value={drawn}>
      {children}
      {value ? <NotesDrawer key={owner} annotations={value} /> : null}
    </ChartAnnotationsContext>
  )
}
