import { timestampFromDate, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { atom, type Setter } from 'jotai'
import { atomFamily } from 'jotai-family'
import { trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { annotationsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { noteKind } from '@/lib/note-origin'
import { errorReason } from '@/lib/rpc-error'

// A project's notes over [fromMs, toMs), the window one chart draws. all reads every one of them, for a page that lists
// notes, where a chart stops at MAX_NOTE_PAGES.
export interface AnnotationWindow {
  projectId: string
  fromMs: number
  toMs: number
  all?: boolean
}

// Names a window: two are one when they read the same notes.
export const windowKey = ({ projectId, fromMs, toMs, all }: AnnotationWindow) =>
  // oxlint-disable-next-line pug/no-bare-text -- a key
  `${projectId} ${fromMs} ${toMs}${all ? ' all' : ''}`

const sameAnnotationWindow = (a: AnnotationWindow, b: AnnotationWindow) => windowKey(a) === windowKey(b)

// Bumped by every write, so every window reads its notes again.
export const annotationsRevisionAtom = atom(0)

// The most notes one List call returns.
const PAGE_SIZE = 500
// The most pages a chart's window reads, so at most 1,000 notes: a page can hold fewer than asked for and still not be
// the last. A chart can't show more usefully, and a window holding thousands would otherwise read until it had them all.
export const MAX_NOTE_PAGES = 2

// A window's notes, and whether it holds more than a read takes. Its charts then draw the earliest ones,
// the ones read, and say the later ones are left out, so a member can still manage the notes they show.
export interface WindowNotes {
  notes: Annotation[]
  overflow: boolean
}

// One atom per window, compared by value, so the charts on a page that share a window fetch its
// notes once. A window sends its own project's header, not the active project's, so a window
// cached for one project never holds another project's notes.
export const annotationsAtom = atomFamily((w: AnnotationWindow) => {
  // Whether a page shows the window: undefined until one does, since a read starts before its page is there.
  let shown: boolean | undefined
  const read = atom(
    async (get): Promise<WindowNotes> => {
      // Above the first await: jotai only tracks a dependency read synchronously.
      get(annotationsRevisionAtom)
      const rpc = get(annotationsRPCAtom)
      const headers = { 'x-project-id': w.projectId }
      const startTime = timestampFromMs(w.fromMs)
      const endTime = timestampFromMs(w.toMs)
      const notes: Annotation[] = []
      const asked = new Set<string>()
      let pageToken = ''
      for (let page = 0; w.all || page < MAX_NOTE_PAGES; page++) {
        // It would go round forever. The notes it never gets to are the newest, so the ones read can't stand for all.
        if (asked.has(pageToken)) {
          // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
          const error = new Error('The server gave out a page of notes twice')
          reportError(error)
          throw error
        }
        asked.add(pageToken)
        const resp = await rpc.list({ startTime, endTime, pageSize: PAGE_SIZE, pageToken }, { headers })
        notes.push(...resp.annotations)
        pageToken = resp.nextPageToken
        // Once the last page to show the window has left it, nobody waits for the rest.
        if (!pageToken || shown === false) break
      }
      // A token after the last page read: the window holds more.
      return { notes, overflow: pageToken !== '' }
    },
    // Writable only because jotai calls onMount on no other atom.
    () => {},
  )
  read.onMount = () => {
    shown = true
    return () => {
      shown = false
    }
  }
  return read
}, sameAnnotationWindow)

// How many of the charts on screen are without their notes because those failed to load. Each counts itself.
export const chartsWithoutNotesAtom = atom(0)

export const notesLoadFailedAtom = atom(get => get(chartsWithoutNotesAtom) > 0)

// The notes that each of the charts on screen draws. Each adds its own.
export const drawnNotesAtom = atom<Annotation[][]>([])

// All of those once, in the order the server lists them. The page prints this list under its charts, and each note's
// number in it on its chips.
export const printedNotesAtom = atom(get => {
  const notes = new Map(
    get(drawnNotesAtom)
      .flat()
      .map(note => [note.id, note]),
  )
  const startMs = ({ startTime }: Annotation) => (startTime ? timestampMs(startTime) : 0)
  return [...notes.values()].sort((a, b) => startMs(a) - startMs(b) || (a.id < b.id ? -1 : 1))
})

export const noteNumbersAtom = atom(get => new Map(get(printedNotesAtom).map(({ id }, i) => [id, i + 1])))

// Reads every window's notes again, and ends once each has answered or failed.
export const rereadNotesAtom = atom(null, async (get, set) => {
  set(annotationsRevisionAtom, n => n + 1)
  await Promise.allSettled([...annotationsAtom.getParams()].map(window => get(annotationsAtom(window))))
})

// What a person writes of a note. Without an emoji it draws its category's, and without a uri it has no link. Without
// an end it is at its start alone, unless it is ongoing. chartQuery is the chart it is written on, which a new note
// alone has here: an edit leaves a note the one it was written on.
export interface NoteDraft {
  text: string
  start: Date
  end?: Date
  ongoing: boolean
  emoji: string
  category: Category
  uri: string
  chartQuery?: InsightQuerySpec
}

export const emptyNote = (start: Date): NoteDraft => ({
  text: '',
  start,
  ongoing: false,
  emoji: '',
  category: Category.UNSPECIFIED,
  uri: '',
})

// The fields an edit can replace, as the server names them.
export type NoteField = 'text' | 'start_time' | 'end_time' | 'ongoing' | 'emoji' | 'category' | 'uri'

// A draft in the fields of the API.
export const draftFields = ({ start, end, ...written }: NoteDraft) => ({
  ...written,
  startTime: timestampFromDate(start),
  endTime: end && timestampFromDate(end),
})

// The reasons for refusing a write that say the note is no longer as it was read.
const OUTDATED = ['ANNOTATION_CHANGED', 'ANNOTATION_NOT_FOUND']

// Has every window read its notes again once a write is done, or refused for what they don't have yet.
const rereadAfter = async <T>(set: Setter, write: Promise<T>) => {
  const reread = () => set(annotationsRevisionAtom, n => n + 1)
  try {
    const answer = await write
    reread()
    return answer
  } catch (err) {
    if (OUTDATED.includes(errorReason(err) ?? '')) reread()
    throw err
  }
}

// The only kind the server lets anyone write, edit or end.
const BY_PERSON = { noteKind: noteKind(Origin.PERSON) }

const shapeOf = ({ end, ongoing }: NoteDraft) => {
  if (ongoing) return 'ongoing'
  return end ? 'range' : 'moment'
}

// Answers with the note as the server has it.
export const createAnnotationAtom = atom(null, async (get, set, draft: NoteDraft) => {
  const creation = get(annotationsRPCAtom).create(draftFields(draft), { headers: get(projectHeaderAtom) })
  const { annotation } = await rereadAfter(set, creation)
  const details = { ...BY_PERSON, noteCategory: Category[draft.category].toLowerCase(), noteShape: shapeOf(draft) }
  trackFeature({ featureId: 'notes.create', featureName: 'Add note' }, details)
  return annotation
})

// A note as it was read. The server refuses a write to it once someone else has changed it, unless the etag is empty:
// then the last write wins.
export type ReadNote = Pick<Annotation, 'id' | 'etag'>

// The server takes a request without an etag, and refuses one whose etag is empty.
const asRead = ({ id, etag }: ReadNote) => ({ id, etag: etag || undefined })

// Replaces only the fields it names.
export const updateAnnotationAtom = atom(
  null,
  async (get, set, note: ReadNote, draft: NoteDraft, fields: NoteField[]) => {
    const request = { ...asRead(note), ...draftFields(draft), updateMask: { paths: fields } }
    await rereadAfter(set, get(annotationsRPCAtom).update(request, { headers: get(projectHeaderAtom) }))
    trackFeature({ featureId: 'notes.edit', featureName: 'Edit note' }, BY_PERSON)
  },
)

// Ends an ongoing note.
export const endAnnotationAtom = atom(null, async (get, set, note: ReadNote, at: Date) => {
  const end = { endTime: timestampFromDate(at), ongoing: false, updateMask: { paths: ['end_time', 'ongoing'] } }
  const request = { ...asRead(note), ...end }
  await rereadAfter(set, get(annotationsRPCAtom).update(request, { headers: get(projectHeaderAtom) }))
  trackFeature({ featureId: 'notes.end', featureName: 'End note' }, BY_PERSON)
})

export const deleteAnnotationAtom = atom(null, async (get, set, note: ReadNote & Pick<Annotation, 'origin'>) => {
  await rereadAfter(set, get(annotationsRPCAtom).delete(asRead(note), { headers: get(projectHeaderAtom) }))
  trackFeature({ featureId: 'notes.delete', featureName: 'Delete note' }, { noteKind: noteKind(note.origin) })
})
