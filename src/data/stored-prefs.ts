import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

// Choices kept in this browser under one key. read makes sense of what is stored there, where another build or a hand
// edit can leave anything, and a write replaces only the choices it names.
export const storedPrefsAtom = <T extends object>(key: string, read: (stored: unknown) => T) => {
  const storedAtom = atomWithStorage<unknown>(key, null, undefined, { getOnInit: true })
  // Choices storage didn't keep, which hold for the session: storage is read again each time a reader mounts.
  const unsavedAtom = atom<T | null>(null)
  return atom(
    get => get(unsavedAtom) ?? read(get(storedAtom)),
    (get, set, changed: Partial<T>) => {
      const prefs = { ...(get(unsavedAtom) ?? read(get(storedAtom))), ...changed }
      let kept = false
      try {
        set(storedAtom, prefs)
        // Out of reach, storage takes the write without a word.
        kept = localStorage.getItem(key) === JSON.stringify(prefs)
      } catch {
        // Storage refused the write.
      }
      set(unsavedAtom, kept ? null : prefs)
    },
  )
}
