import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

// Choices kept in this browser under one key. read makes sense of what is stored there, where another build or a hand
// edit can leave anything, and a write replaces only the choices it names.
export const storedPrefsAtom = <T extends object>(key: string, read: (stored: unknown) => T) => {
  const storedAtom = atomWithStorage<unknown>(key, null, undefined, { getOnInit: true })
  return atom(
    get => read(get(storedAtom)),
    (get, set, changed: Partial<T>) => {
      try {
        set(storedAtom, { ...read(get(storedAtom)), ...changed })
      } catch {
        // Storage refused the write; the choice still holds for this session.
      }
    },
  )
}
