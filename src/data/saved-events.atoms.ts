import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { savedEventsRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from './workspace.atoms'

// Others change them too, so a page that opens later than this reads them again.
const FRESH_MS = 60_000

interface ProjectSavedEvents {
  projectId: string
  // By name, then the deleted ones, whose names their charts still say. Null until the server has answered.
  events: SavedEvent[] | null
  // Whether the server knows saved events. One of another origin that doesn't fails the CORS preflight, and reads as
  // failed.
  available: boolean
  // Whether the last request for them failed. The ones from before it stay.
  failed: boolean
}

const resultAtom = atom<ProjectSavedEvents | null>(null)
// The last request for them. An answer to one before it can't land over a later one.
const requestAtom = atom<{ projectId: string; at: number } | null>(null)

// Paired with their project, so the next one never shows the last one's.
export const savedEventsAtom = atom(get => {
  const result = get(resultAtom)
  return result?.projectId === get(activeProjectAtom)?.id ? result : null
})

const loadSavedEventsAtom = atom(null, async (get, set) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return

  const request = { projectId, at: Date.now() }
  set(requestAtom, request)
  try {
    const options = { headers: get(projectHeaderAtom) }
    const { savedEvents } = await get(savedEventsRPCAtom).list({ showDeleted: true }, options)
    if (get(requestAtom) !== request) return
    set(resultAtom, { projectId, events: savedEvents, available: true, failed: false })
  } catch (err) {
    const available = !(err instanceof ConnectError && err.code === Code.Unimplemented)
    if (available) console.error('Loading the saved events failed', err)
    if (get(requestAtom) !== request) return
    // Another project can be open by now, so the ones from before are looked up by the project that was asked about.
    const before = get(resultAtom)
    const events = before?.projectId === projectId ? before.events : null
    set(resultAtom, { projectId, events, available, failed: available })
  }
})

/** Reads the project's saved events for whoever needs them, unless they are there or on their way. */
export const ensureSavedEventsAtom = atom(null, async (get, set) => {
  const last = get(requestAtom)
  const isFresh = last?.projectId === get(activeProjectAtom)?.id && last !== null && Date.now() - last.at < FRESH_MS
  if (isFresh && !get(savedEventsAtom)?.failed) return
  await set(loadSavedEventsAtom)
})
