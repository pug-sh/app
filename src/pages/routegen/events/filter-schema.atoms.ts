import { t } from '@lingui/core/macro'
import { atom } from 'jotai'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { fetchSchemaForKind, noteNamesAtom } from '@/hooks/use-global-filter-schema'

export const filterSchemaErrorAtom = atom<string | null>(null)
export const filterSchemaProjectIdAtom = atom<string | null>(null)

// The project's events as the server listed them, and those that have come in since. The server keeps its list for five
// minutes, so one that is read later can still lack them.
const listedAtom = atom<GetFilterSchemaResponse | null>(null)
const arrivedAtom = atom<{ projectId: string; events: EventNameMeta[] } | null>(null)

export const filterSchemaAtom = atom(
  get => {
    const schema = get(listedAtom)
    const arrived = get(arrivedAtom)
    if (!schema || !arrived || arrived.projectId !== get(filterSchemaProjectIdAtom)) return schema
    const missing = arrived.events.filter(({ name }) => !schema.events.some(event => event.name === name))
    return missing.length > 0 ? { ...schema, events: [...schema.events, ...missing] } : schema
  },
  (_get, set, schema: GetFilterSchemaResponse | null) => {
    set(listedAtom, schema)
    if (schema) set(noteNamesAtom, schema.events)
  },
)

// The active project's events: none where they can't be read, and null until they're known. The first drawing after a
// change of project still finds the other one's stored.
export const projectEventsAtom = atom(get => {
  if (get(filterSchemaProjectIdAtom) !== get(activeProjectAtom)?.id) return null
  if (get(filterSchemaErrorAtom)) return []
  return get(filterSchemaAtom)?.events ?? null
})

// The events by which to tell whether one has come in, or null where that can't be told, as after a failure.
export const knownEventsAtom = atom(get => (get(filterSchemaErrorAtom) ? null : get(projectEventsAtom)))

/** Asks for events that aren't in the list. One that has come in since joins it, and its properties are read again. */
export const askForEventsAtom = atom(null, async (get, set, kinds: readonly string[]) => {
  const headers = get(projectHeaderAtom)
  const projectId = get(activeProjectAtom)?.id
  if (!headers || !projectId) return
  const ask = async (kind: string) => {
    const { events } = await fetchSchemaForKind(kind, get(insightsRPCAtom), headers)
    const event = events.find(({ name }) => name === kind)
    if (!event || get(activeProjectAtom)?.id !== projectId) return
    const arrived = get(arrivedAtom)
    const others = arrived?.projectId === projectId ? arrived.events : []
    if (others.some(({ name }) => name === kind)) return
    set(arrivedAtom, { projectId, events: [...others, event] })
    set(noteNamesAtom, [event])
  }
  // One that failed is asked for again a minute later.
  await Promise.allSettled(kinds.map(ask))
})

export const fetchFilterSchemaAtom = atom(null, async (get, set, kindFilter?: string) => {
  const project = get(activeProjectAtom)
  if (!project) {
    set(filterSchemaAtom, null)
    set(filterSchemaErrorAtom, null)
    set(filterSchemaProjectIdAtom, null)
    return null
  }

  const insightsRPC = get(insightsRPCAtom)
  const headers = get(projectHeaderAtom)
  const requestedProjectId = project.id
  // The same project's list stays up while it is read again, or what a page says by it would come and go.
  if (get(filterSchemaProjectIdAtom) !== requestedProjectId) set(filterSchemaAtom, null)
  set(filterSchemaErrorAtom, null)
  set(filterSchemaProjectIdAtom, requestedProjectId)
  try {
    const resp = await insightsRPC.getFilterSchema({ eventKind: kindFilter ?? '' }, { headers })
    if (get(activeProjectAtom)?.id !== requestedProjectId) return null
    set(filterSchemaAtom, resp)
    return resp
  } catch (err) {
    if (get(activeProjectAtom)?.id !== requestedProjectId) return null
    const message = err instanceof Error ? err.message : t`Failed to load filter schema`
    console.error('fetchFilterSchema failed:', err)
    set(filterSchemaAtom, null)
    set(filterSchemaErrorAtom, message)
    return null
  }
})

// Fetches the active project's schema unless it is loaded or loading; a failed read is fetched again.
export const ensureFilterSchemaAtom = atom(null, (get, set) => {
  const project = get(activeProjectAtom)
  if (project && get(filterSchemaProjectIdAtom) === project.id && !get(filterSchemaErrorAtom)) return
  return set(fetchFilterSchemaAtom)
})
