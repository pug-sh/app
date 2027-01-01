import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampNow } from '@bufbuild/protobuf/wkt'
import { type CallOptions, type Client, Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import {
  type CreateRequestSchema,
  type SavedEvent,
  SavedEventSchema,
  type SavedEventsService,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { savedEventsRPCAtom } from '@/api/rpc'
import { canAtom } from '@/auth/permissions'
import { liveOnes } from '@/lib/saved-events'
import { activeProjectAtom, projectHeaderAtom } from './workspace.atoms'

// The server's limit, which no proto says.
export const MAX_SAVED_EVENTS = 50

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

/** Whether somebody can save another event: not a viewer, nor in a project that has as many as it can. */
export const canSaveEventAtom = atom(get => {
  const events = get(savedEventsAtom)?.events
  return !!events && liveOnes(events).length < MAX_SAVED_EVENTS && get(canAtom)('create', 'saved_event')
})

export const loadSavedEventsAtom = atom(null, async (get, set) => {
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

// As the server lists them.
const inOrder = (events: SavedEvent[]) => {
  const live = liveOnes(events).sort((a, b) => a.displayName.localeCompare(b.displayName))
  return [...live, ...events.filter(({ deleteTime }) => deleteTime)]
}

// Sends a change, and returns what it did to the list, or nothing where the answer doesn't say.
type Send = (
  savedEventsRPC: Client<typeof SavedEventsService>,
  options: CallOptions,
) => Promise<((events: SavedEvent[]) => SavedEvent[]) | undefined>

// Done once the list has the change, which it takes from the answer: a chart is drawn with it at once, and reading them
// again can fail. They are read again behind that. Throws what the server refused with, and only once they have been
// read, since a refusal can mean that somebody else changed them.
const writeAtom = atom(null, async (get, set, send: Send) => {
  const projectId = get(activeProjectAtom)?.id
  const isOpen = () => get(activeProjectAtom)?.id === projectId
  let isIn = false
  try {
    const change = await send(get(savedEventsRPCAtom), { headers: get(projectHeaderAtom) })
    const result = isOpen() ? get(savedEventsAtom) : null
    if (change && result?.events) {
      set(resultAtom, { ...result, events: inOrder(change(result.events)) })
      isIn = true
    }
  } finally {
    if (isOpen()) {
      const reading = set(loadSavedEventsAtom)
      if (!isIn) await reading
    }
  }
})

type Fields = Pick<MessageInitShape<typeof CreateRequestSchema>, 'displayName' | 'events'>

/** Saves one, and returns it for the chart that it was made for. */
export const createSavedEventAtom = atom(null, async (_get, set, fields: Fields) => {
  let added: SavedEvent | undefined
  await set(writeAtom, async (savedEventsRPC, options) => {
    added = (await savedEventsRPC.create(fields, options)).savedEvent
    const saved = added
    // It can be there already, when they were read meanwhile.
    return saved && (events => [...events.filter(({ id }) => id !== saved.id), saved])
  })
  trackFeature({ featureId: 'saved_events.create', featureName: 'Save an event' })
  return added
})

// Sends only what changed, so the rest stays as somebody else may have left it.
export const updateSavedEventAtom = atom(
  null,
  async (_get, set, { id, etag }: SavedEvent, changes: Partial<Fields>) => {
    await set(writeAtom, async (savedEventsRPC, options) => {
      const { savedEvent: changed } = await savedEventsRPC.update({ id, etag, ...changes }, options)
      if (!changed) return undefined
      return events =>
        events.map(each => {
          if (each.id !== id) return each
          // Only the list counts where it's used.
          return create(SavedEventSchema, { ...changed, tileCount: each.tileCount, linkCount: each.linkCount })
        })
    })
    trackFeature({ featureId: 'saved_events.change', featureName: 'Change a saved event' })
  },
)

export const deleteSavedEventAtom = atom(null, async (_get, set, { id, etag }: SavedEvent) => {
  await set(writeAtom, async (savedEventsRPC, options) => {
    await savedEventsRPC.delete({ id, etag }, options)
    const without = ({ displayName }: SavedEvent) =>
      create(SavedEventSchema, { id, displayName, deleteTime: timestampNow() })
    return events => events.map(each => (each.id === id ? without(each) : each))
  })
  trackFeature({ featureId: 'saved_events.delete', featureName: 'Delete a saved event' })
})
