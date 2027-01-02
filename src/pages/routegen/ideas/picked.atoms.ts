import { atom, type Getter } from 'jotai'
import { atomFamily } from 'jotai-family'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { storedPrefsAtom } from '@/data/stored-prefs'
import { activeProjectAtom } from '@/data/workspace.atoms'

interface IdeasPrefs {
  // What the page was left with: the digest of an aim's key.
  aim?: number
}

const readPrefs = (stored: unknown): IdeasPrefs => {
  const { aim } = (stored ?? {}) as Partial<Record<keyof IdeasPrefs, unknown>>
  return typeof aim === 'number' ? { aim } : {}
}

const prefsAtom = atomFamily((whose: string) => storedPrefsAtom(`pug:ideas:${whose}`, readPrefs))
const activeAtom = (get: Getter) => prefsAtom(`${get(customerIdAtom) ?? ''}:${get(activeProjectAtom)?.id ?? ''}`)

// What the person signed in wants more of, in the project on screen and in this browser.
export const ideasPrefsAtom = atom(
  get => get(activeAtom(get)),
  (get, set, changed: IdeasPrefs) => set(activeAtom(get), changed),
)
