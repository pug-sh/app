import { timestampFromDate, timestampFromMs } from '@bufbuild/protobuf/wkt'
import { atom } from 'jotai'
import { atomFamily } from 'jotai-family'
import { type Annotation, Category } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { annotationsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'

// A project's notes over [fromMs, toMs), the window one chart draws.
export interface AnnotationWindow {
  projectId: string
  fromMs: number
  toMs: number
}

// Two windows are one when they name the same project and instants.
export const sameAnnotationWindow = (a: AnnotationWindow, b: AnnotationWindow) =>
  a.projectId === b.projectId && a.fromMs === b.fromMs && a.toMs === b.toMs

// Bumped by every write, so every window reads its notes again.
export const annotationsRevisionAtom = atom(0)

// The most notes one List call returns.
const PAGE_SIZE = 500
// The most pages a window reads, so 1,000 notes. A chart can't show more usefully, and a window holding
// thousands would otherwise read until it had them all.
export const MAX_NOTE_PAGES = 2

// A window's notes, and whether it holds more than a read takes. Its charts then draw none of them: the
// first 1,000 alone would leave the rest out without a word.
export interface WindowNotes {
  notes: Annotation[]
  overflow: boolean
}

// One atom per window, compared by value, so the charts on a page that share a window fetch its
// notes once. A window sends its own project's header, not the active project's, so a window
// cached for one project never holds another project's notes.
export const annotationsAtom = atomFamily(
  (w: AnnotationWindow) =>
    atom(async (get): Promise<WindowNotes> => {
      // Above the first await: jotai only tracks a dependency read synchronously.
      get(annotationsRevisionAtom)
      const rpc = get(annotationsRPCAtom)
      const headers = { 'x-project-id': w.projectId }
      const startTime = timestampFromMs(w.fromMs)
      const endTime = timestampFromMs(w.toMs)
      const notes: Annotation[] = []
      let pageToken = ''
      for (let page = 0; page < MAX_NOTE_PAGES; page++) {
        const resp = await rpc.list({ startTime, endTime, pageSize: PAGE_SIZE, pageToken }, { headers })
        notes.push(...resp.annotations)
        pageToken = resp.nextPageToken
        if (!pageToken) break
      }
      // A token after the last page read: the window holds more.
      return { notes, overflow: pageToken !== '' }
    }),
  sameAnnotationWindow,
)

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

// Answers with the note as the server has it.
export const createAnnotationAtom = atom(null, async (get, set, draft: NoteDraft) => {
  const { annotation } = await get(annotationsRPCAtom).create(draftFields(draft), { headers: get(projectHeaderAtom) })
  set(annotationsRevisionAtom, n => n + 1)
  return annotation
})

// Replaces only the fields it names.
export const updateAnnotationAtom = atom(
  null,
  async (get, set, { id }: Annotation, draft: NoteDraft, fields: NoteField[]) => {
    await get(annotationsRPCAtom).update(
      { id, ...draftFields(draft), updateMask: { paths: fields } },
      { headers: get(projectHeaderAtom) },
    )
    set(annotationsRevisionAtom, n => n + 1)
  },
)

// Ends an ongoing note.
export const endAnnotationAtom = atom(null, async (get, set, { id }: Annotation, at: Date) => {
  await get(annotationsRPCAtom).update(
    { id, endTime: timestampFromDate(at), ongoing: false, updateMask: { paths: ['end_time', 'ongoing'] } },
    { headers: get(projectHeaderAtom) },
  )
  set(annotationsRevisionAtom, n => n + 1)
})

export const deleteAnnotationAtom = atom(null, async (get, set, { id }: Annotation) => {
  await get(annotationsRPCAtom).delete({ id }, { headers: get(projectHeaderAtom) })
  set(annotationsRevisionAtom, n => n + 1)
})
