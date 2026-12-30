import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { customerIdAtom } from '@/auth/jwt.atoms'

// The oldest go first.
const MOST_KEPT = 500

// Stamped with the customer, as lastProjectAtom is. How far each replay was watched in this browser, in whole seconds
// from the start of its visit, the last one watched last.
const storeAtom = atomWithStorage<{ customerId: string; upTo: Record<string, number> }>(
  'pug:replaysWatched',
  { customerId: '', upTo: {} },
  undefined,
  { getOnInit: true },
)

const NONE: Record<string, number> = {}

export const watchedAtom = atom(
  get => {
    const stored = get(storeAtom)
    const customerId = get(customerIdAtom)
    return customerId && stored?.customerId === customerId ? (stored.upTo ?? NONE) : NONE
  },
  // Takes ms, at every frame of a replay, and keeps the furthest.
  (get, set, sessionId: string, at: number) => {
    const customerId = get(customerIdAtom)
    const upTo = get(watchedAtom)
    const second = Math.ceil(at / 1000)
    if (!customerId || second <= (upTo[sessionId] ?? 0)) return
    const { [sessionId]: _, ...others } = upTo
    const kept = [...Object.entries(others), [sessionId, second]].slice(-MOST_KEPT)
    set(storeAtom, { customerId, upTo: Object.fromEntries(kept) })
  },
)
