import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { useEffect, useEffectEvent, useMemo, useRef } from 'react'
import { useLocation } from 'wouter'
import { trackEvent, trackFeature } from '@/analytics/pug'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { sectionOf } from '@/components/layout/sections'
import { noteKind } from '@/lib/note-origin'
import { openNotesOfAtom } from './notes-drawer-state'

const countOpened = (kind: string) =>
  trackFeature({ featureId: 'notes.open', featureName: 'Open note' }, { noteKind: kind })

// Counts what an owner's drawer is opened on, whatever opened it: a chip, a link, or a row of a list. notes are all that
// it can show.
export const useCountOpenedNotes = (owner: string, notes: Annotation[]) => {
  const openAtom = useMemo(() => openNotesOfAtom(owner), [owner])
  // Every opening has ids of its own. note is the one picked from a list, or being edited. Typing changes neither.
  const ids = useAtomValue(useMemo(() => selectAtom(openAtom, open => open?.ids), [openAtom]))
  const noteId = useAtomValue(useMemo(() => selectAtom(openAtom, open => open?.note?.id), [openAtom]))
  const countNote = useEffectEvent((id: string) => {
    const note = notes.find(each => each.id === id)
    if (note) countOpened(noteKind(note.origin))
  })

  useEffect(() => {
    if (ids?.length === 1) countNote(ids[0])
    else if (ids?.length) countOpened('several')
  }, [ids])

  useEffect(() => {
    if (noteId && ids && ids.length > 1) countNote(noteId)
  }, [ids, noteId])
}

// How long notes have to be on a page to count as shown.
const SHOWN_AFTER_MS = 1_000

// Counts the notes on a page, once a visit for each kind. noteCount is how many there were when the kind was first
// reported: a second event for the ones that come later would count the visit twice. Another dashboard is another visit,
// though React keeps the page as its address changes.
export const useCountShownNotes = (notes: Annotation[]) => {
  const [path] = useLocation()
  const visit = useRef({ path, counted: new Set<string>() })
  const kinds = notes.map(({ origin }) => noteKind(origin))
  // The wait goes by this: a page may put together a new list each time it is drawn, which would start it again.
  const key = kinds.join()

  useEffect(() => {
    const timer = setTimeout(() => {
      if (visit.current.path !== path) visit.current = { path, counted: new Set() }
      const { counted } = visit.current
      const page = sectionOf(path)?.section ?? 'unknown'
      for (const kind of new Set(kinds)) {
        if (counted.has(kind)) continue
        counted.add(kind)
        trackEvent('notes_shown', { noteKind: kind, noteCount: kinds.filter(each => each === kind).length, page })
      }
    }, SHOWN_AFTER_MS)
    return () => clearTimeout(timer)
  }, [key, path])
}
