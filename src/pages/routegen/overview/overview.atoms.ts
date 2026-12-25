import { t } from '@lingui/core/macro'
import { atom, type Getter, type Setter } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { recallSchema, rememberSchema } from '@/data/remembered'
import { storedPrefsAtom } from '@/data/stored-prefs'
import { activeProjectAtom, lastOrgIdAtom, lastProjectByOrgAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { type Bindings, pickBindings } from './tile-bindings'
import type { OverviewMode } from './url-state'

// A durable per-browser preference (like theme) rather than URL state, so it survives reloads and
// stays out of shared links. getOnInit puts the stored value on the first synchronous render: the
// overview page seeds its time-range window from the mode in a useState initializer.
//
// Typed as the string it actually is: browsers that used the view before the rename hold 'web', so
// reading it as an OverviewMode would type-lie.
const storedOverviewModeAtom = atomWithStorage('pug:overviewMode', 'traffic', undefined, {
  getOnInit: true,
})

// Set once the server refuses SESSION_STATS, as one that predates it does. The stat tiles then ask per stat, as they
// did before it, until the page loads again.
export const sessionStatsRefusedAtom = atom(false)

// The same for USUAL_RANGE: the chart then asks for nothing beside its own answer.
export const usualRangeRefusedAtom = atom(false)

// Whether a project's last answer said what is usual, kept in this browser. Only a busy project's does, and only the
// answer tells, so the chart leaves room for the next one by the last.
export const hadUsualAtom = atomFamily((projectId: string) =>
  storedPrefsAtom(`pug:usual:${projectId}`, stored => ({
    had: (stored as { had?: unknown } | null)?.had === true,
  })),
)

const isOverviewMode = (value: string): value is OverviewMode => value === 'traffic' || value === 'product'

// Ids predate the rename from web to traffic; renaming one would end the shipped series and restart it at
// zero with no backfill, so only the name follows the UI.
const MODE_FEATURE_ID: Record<OverviewMode, string> = { traffic: 'overview.mode.web', product: 'overview.mode.product' }

export const overviewModeAtom = atom(
  get => {
    const stored = get(storedOverviewModeAtom)
    return isOverviewMode(stored) ? stored : 'traffic'
  },
  (_get, set, next: OverviewMode) => {
    // On the atom rather than the toggle, so any future entry point counts too.
    trackFeature({ featureId: MODE_FEATURE_ID[next], featureName: `Switch to ${next} analytics` })
    set(storedOverviewModeAtom, next)
  },
)

type OverviewSchemaState = {
  projectId: string
  schema: GetFilterSchemaResponse | null
  error: string | null
  // The boot prefetch, until a fetch adopts it.
  prefetch?: Promise<GetFilterSchemaResponse>
  // The schema is the last visit's, and the prefetch hasn't answered.
  remembered?: boolean
}

const overviewSchemaStateAtom = atom<OverviewSchemaState | null>(null)

// Owned by the project it was fetched for. The page remounts on a project switch but this
// module-level state doesn't, so an ungated read hands the first commit under the new project the
// previous one's schema, long enough for its tiles to fire queries against the wrong bindings.
const ownedState = (get: Getter) => {
  const state = get(overviewSchemaStateAtom)
  return state?.projectId === get(activeProjectAtom)?.id ? state : null
}

export const overviewSchemaAtom = atom(get => ownedState(get)?.schema ?? null)
export const overviewSchemaErrorAtom = atom(get => ownedState(get)?.error ?? null)

// An answer, which the next visit starts from.
const landSchema = (get: Getter, set: Setter, projectId: string, schema: GetFilterSchemaResponse) => {
  set(overviewSchemaStateAtom, { projectId, schema, error: null })
  rememberSchema(get(customerIdAtom), projectId, schema)
}

// Asked at boot alongside the workspace. Only for the last project opened in the stored org: a project
// this account can't open is refused as Unauthenticated, which makes the transport refresh the session.
export const prefetchOverviewSchemaAtom = atom(null, (get, set, routeProjectId: string | null) => {
  const projectId = get(lastProjectByOrgAtom)[get(lastOrgIdAtom)]
  if (!projectId || (routeProjectId && routeProjectId !== projectId)) return
  const current = get(overviewSchemaStateAtom)
  if (current?.prefetch && current.projectId === projectId) return
  const prefetch = get(insightsRPCAtom).getFilterSchema({}, { headers: { 'x-project-id': projectId } })
  const schema = recallSchema(get(customerIdAtom), projectId)
  const pending = { projectId, schema, error: null, prefetch, remembered: schema !== null }
  set(overviewSchemaStateAtom, pending)
  const settle = (state: OverviewSchemaState | null) => {
    if (get(overviewSchemaStateAtom) === pending) set(overviewSchemaStateAtom, state)
  }
  // A fetch that adopted it reports a failure itself; otherwise drop it, so the first fetch asks again.
  prefetch.then(
    schema => settle({ ...pending, schema, remembered: false }),
    () => settle(null),
  )
})

export const fetchOverviewSchemaAtom = atom(null, async (get, set) => {
  const insightsRPC = get(insightsRPCAtom)
  const headers = get(projectHeaderAtom)
  const projectId = get(activeProjectAtom)?.id
  // Safe to leave the state alone: with no project the page renders NoProject, and any state left
  // over from the last one is already gated out by ownership.
  if (!headers || !projectId) return
  // Only the first fetch adopts the prefetch: a retry, or a later visit, asks again.
  const owned = ownedState(get)
  if (owned?.prefetch && owned.schema && !owned.remembered) {
    landSchema(get, set, projectId, owned.schema)
    return
  }
  // A null schema is what the page reads as "still loading", so a return visit keeps the last one while it asks again.
  set(overviewSchemaStateAtom, { projectId, schema: owned?.schema ?? null, error: null })
  // A response outlives the request that asked for it, and the loser lands last: without this a
  // late reply for the old project overwrites the new one's and the page never finishes loading.
  const stale = () => get(activeProjectAtom)?.id !== projectId
  try {
    const resp = await (owned?.prefetch ?? insightsRPC.getFilterSchema({}, { headers }))
    if (stale()) return
    landSchema(get, set, projectId, resp)
  } catch (err) {
    if (stale()) return
    if (ownedState(get)?.schema) {
      console.error('overview schema refresh failed', err)
      return
    }
    // No toast: a reason's words can advise a shorter time range, which this request doesn't have.
    set(overviewSchemaStateAtom, { projectId, schema: null, error: t`Failed to load project overview` })
    console.error('overview schema load failed', err)
    reportError(err)
  }
})

// The setup screen's poll. Returns whether the fetch succeeded: the poll ignores a miss, "Check now" reports it.
export const pollOverviewSchemaAtom = atom(null, async (get, set) => {
  const insightsRPC = get(insightsRPCAtom)
  const headers = get(projectHeaderAtom)
  const projectId = get(activeProjectAtom)?.id
  if (!headers || !projectId) return false
  try {
    const resp = await insightsRPC.getFilterSchema({}, { headers })
    if (get(activeProjectAtom)?.id !== projectId) return false
    landSchema(get, set, projectId, resp)
    return true
  } catch (err) {
    console.error('overview schema poll failed', err)
    return false
  }
})

export const overviewBindingsAtom = atom<Bindings | null>(get => {
  const schema = get(overviewSchemaAtom)
  if (!schema) return null
  return pickBindings(schema.events)
})
