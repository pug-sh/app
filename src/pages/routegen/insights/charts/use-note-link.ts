import { atom, useSetAtom, useStore } from 'jotai'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { WindowNotes } from '@/data/annotations.atoms'
import { dropNoteParam, readNoteParam } from '@/lib/note-link'
import { openNotesAtom } from './notes-drawer-state'

// The owners whose charts may have the note the page's URL links to: every one on the page, until its notes load
// without it.
const mayHaveLinkedAtom = atom<readonly string[]>([])

// Opens the note the page's URL links to on the first of its charts to load it, and says so when none of them has it.
// Each provider answers once, for its first notes: undefined while they load, null when they fail to. Later ones may
// lack it because the reader deleted it, or picked another window.
export const useNoteLink = (owner: string | undefined, loaded: WindowNotes | null | undefined) => {
  const store = useStore()
  const setMayHave = useSetAtom(mayHaveLinkedAtom)

  useEffect(() => {
    if (!owner || !readNoteParam(window.location.search)) return
    setMayHave(owners => [...owners, owner])
    return () => setMayHave(owners => owners.filter(other => other !== owner))
  }, [owner, setMayHave])

  const answered = useRef(false)
  useEffect(() => {
    const linked = readNoteParam(window.location.search)
    if (!owner || !linked || loaded === undefined || answered.current) return
    answered.current = true
    // A failed read says so itself.
    if (loaded === null) return
    if (loaded.notes.some(({ id }) => id === linked)) {
      // Unless the reader has opened another in the meantime.
      if (!store.get(openNotesAtom)) store.set(openNotesAtom, { owner, ids: [linked], mode: 'read' })
      return
    }
    // It may well be past the earliest 1,000, which the page says its charts leave out.
    if (loaded.overflow) return
    setMayHave(owners => owners.filter(other => other !== owner))
    if (store.get(mayHaveLinkedAtom).length > 0) return
    toast('This note was deleted or moved.')
    dropNoteParam()
  }, [owner, loaded, store, setMayHave])
}
