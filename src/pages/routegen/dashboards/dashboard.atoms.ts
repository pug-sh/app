import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { atom, type ExtractAtomValue, type Getter } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { trackEvent, trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import type { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import type {
  Dashboard,
  DashboardsServiceUpsertRequest,
  DashboardTileInput,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  DashboardsServiceAddTilesRequestSchema,
  DashboardsServiceDeleteRequestSchema,
  DashboardsServiceUpdateRequestSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { dashboardsRPCAtom } from '@/api/rpc'
import { forgetDashboard } from '@/data/remembered'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { copyOfDashboard } from './copied'
import { dashboardVersion, replacesCopy } from './draft-state'
import { buildUpsertRequest } from './upsert-dashboard'

// oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
const noProject = () => new Error('No active project')
// oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
const noDashboard = (call: string) => new Error(`${call} returned no dashboard`)

type DashboardListState = {
  projectId: string
  dashboards: Dashboard[] | null
  error: string | null
}

const dashboardListStateAtom = atom<DashboardListState | null>(null)

// Mirrors the overview schema: null means "not answered yet" (an in-flight flag flashes the empty state),
// and the state is gated to its project, since the page remounts on a switch and this atom doesn't.
const ownedState = (get: Getter) => {
  const state = get(dashboardListStateAtom)
  return state?.projectId === get(activeProjectAtom)?.id ? state : null
}

export const dashboardListAtom = atom(get => ownedState(get)?.dashboards ?? null)
export const dashboardListErrorAtom = atom(get => ownedState(get)?.error ?? null)

// The second when neither is newer.
const newerOf = (a: Dashboard, b: Dashboard) => (dashboardVersion(a) > dashboardVersion(b) ? a : b)

export const fetchDashboardsAtom = atom(null, async (get, set) => {
  const headers = get(projectHeaderAtom)
  const projectId = get(activeProjectAtom)?.id
  // Safe to leave the state alone: with no project the page renders NoProject, and anything left
  // over from the last one is already gated out by ownership.
  if (!headers || !projectId) return []

  const dashboardsRPC = get(dashboardsRPCAtom)
  // Carries the current list forward so a refetch after create/delete doesn't blank the page; on a
  // switch the owned read is already null, which is what puts the grey rows up.
  set(dashboardListStateAtom, { projectId, dashboards: get(dashboardListAtom), error: null })
  // A response outlives the request that asked for it, and the loser lands last: without this a
  // late reply for the old project overwrites the new one's and the page never finishes loading.
  const stale = () => get(activeProjectAtom)?.id !== projectId
  try {
    const resp = await dashboardsRPC.list({}, { headers })
    if (stale()) return []
    // A save or a read that landed meanwhile can hold a newer copy than this answer.
    const copies = new Map(get(dashboardListAtom)?.map(copy => [copy.id, copy]))
    const dashboards = resp.dashboards.map(answered => newerOf(copies.get(answered.id) ?? answered, answered))
    set(dashboardListStateAtom, { projectId, dashboards, error: null })
    return dashboards
  } catch (err) {
    if (stale()) return []
    console.error('fetchDashboards failed:', err)
    set(dashboardListStateAtom, { projectId, dashboards: get(dashboardListAtom), error: t`Failed to load dashboards` })
    return []
  }
})

// A dashboard's page opens on the list's copy, so each newer answer replaces it: otherwise one saved, then opened again
// before the list is read again, would show as it was before the save.
const keepListedAtom = atom(null, (get, set, answered: Dashboard) => {
  const listed = get(dashboardListStateAtom)
  if (!listed?.dashboards || listed.projectId !== answered.projectId) return
  const dashboards = listed.dashboards.map(copy =>
    copy.id === answered.id && replacesCopy(answered, copy) ? answered : copy,
  )
  set(dashboardListStateAtom, { ...listed, dashboards })
})

// One-shot signal: holds the id of an empty dashboard opened from the list, so the
// detail page opens it in edit mode. Cleared once that dashboard loads.
export const pendingEditDashboardIdAtom = atom<string | null>(null)

// getOnInit, or a hidden link renders once before storage loads.
export const aiSetupHiddenAtom = atomWithStorage('pug:dashboardAiSetupHidden', false, undefined, { getOnInit: true })

export const createDashboardAtom = atom(null, async (get, set, input: { displayName: string; description: string }) => {
  const headers = get(projectHeaderAtom)
  if (!headers) return null

  const dashboardsRPC = get(dashboardsRPCAtom)
  const resp = await dashboardsRPC.create(input, { headers })
  // On the atom rather than the button, so every entry point counts and a new one can't forget.
  // No displayName: that's the customer's text, and featureId already says what happened.
  trackFeature({ featureId: 'dashboard.create', featureName: 'New dashboard' })
  // Not awaited: a first save records the id before anything else, or a stalled list leaves it creating another.
  void set(fetchDashboardsAtom)
  return resp.dashboard ?? null
})

export const deleteDashboardAtom = atom(null, async (get, set, id: string) => {
  const headers = get(projectHeaderAtom)
  if (!headers || !id) return []

  const dashboardsRPC = get(dashboardsRPCAtom)
  await dashboardsRPC.delete(create(DashboardsServiceDeleteRequestSchema, { id }), { headers })
  // The list's delete is an icon-only, hover-revealed row action. Click autocapture reports it as
  // tag `svg` with no text, so without this the click is unattributable.
  trackFeature({ featureId: 'dashboard.delete', featureName: 'Delete dashboard' })
  forgetDashboard()
  // Here too, as a refresh that fails keeps the list it had.
  const listed = ownedState(get)
  if (listed?.dashboards) {
    set(dashboardListStateAtom, { ...listed, dashboards: listed.dashboards.filter(dashboard => dashboard.id !== id) })
  }
  return (await set(fetchDashboardsAtom)) ?? []
})

export const fetchDashboardAtom = atom(null, async (get, set, id: string) => {
  const headers = get(projectHeaderAtom)
  if (!headers || !id) return null

  const dashboardsRPC = get(dashboardsRPCAtom)
  const resp = await dashboardsRPC.get({ id }, { headers })
  if (!resp.dashboard) return null
  set(keepListedAtom, resp.dashboard)
  return resp.dashboard
})

// What it leaves out stays as it is, and an empty password takes the password away.
export type ShareChange = { isPublic?: boolean; sharePassword?: string }

// Changes who can open the dashboard's public page. The backend mints/clears
// Dashboard.shareId based on isPublic. Update overwrites the name and defaults too,
// so the dashboard is read again first: the page's copy can be older than what is saved.
export const shareDashboardAtom = atom(
  null,
  async (get, set, { id, isPublic, sharePassword }: { id: string } & ShareChange) => {
    const headers = get(projectHeaderAtom)
    if (!headers) throw noProject()

    const dashboardsRPC = get(dashboardsRPCAtom)
    const { dashboard: saved } = await dashboardsRPC.get({ id }, { headers })
    if (!saved) throw noDashboard('get')
    const resp = await dashboardsRPC.update(
      create(DashboardsServiceUpdateRequestSchema, {
        id,
        displayName: saved.displayName,
        description: saved.description,
        defaultTimeRange: saved.defaultTimeRange,
        defaultGranularity: saved.defaultGranularity,
        isPublic,
        sharePassword,
      }),
      { headers },
    )
    if (!resp.dashboard) throw noDashboard('update')
    // Counted once it took: an older server leaves a password out of its answer.
    if (sharePassword !== undefined && resp.dashboard.hasSharePassword === (sharePassword !== '')) {
      trackFeature(
        { featureId: 'dashboard.share_password', featureName: 'Password of a shared dashboard' },
        { change: sharePassword ? 'set' : 'remove' },
      )
    }
    // Never its shareId, which opens the dashboard.
    if (!saved.shareId && resp.dashboard.shareId) {
      trackEvent('share', { contentType: 'dashboard', method: 'link', itemId: id })
    }
    set(keepListedAtom, resp.dashboard)
    return resp.dashboard
  },
)

export const upsertDashboardAtom = atom(null, async (get, set, draft: Dashboard, base: Dashboard) => {
  const headers = get(projectHeaderAtom)
  if (!headers) throw noProject()

  const dashboardsRPC = get(dashboardsRPCAtom)
  const resp = await dashboardsRPC.upsert(buildUpsertRequest(draft, base), { headers })
  if (!resp.dashboard) throw noDashboard('upsert')
  // An older server's answer leaves out the share. The base has it: sharing changed since would have refused the save.
  if (!resp.dashboard.shareId) {
    resp.dashboard.shareId = base.shareId
    resp.dashboard.hasSharePassword = base.hasSharePassword
  }
  set(keepListedAtom, resp.dashboard)
  return resp.dashboard
})

const MAX_NAME_LENGTH = 150
export const dashboardName = (name: string) => [...name].slice(0, MAX_NAME_LENGTH).join('')
const copyName = (name: string) => dashboardName(t`Copy of ${name}`)
// What a dashboard from elsewhere is called here.
export const freeDashboardName = (name: string, listed: readonly Dashboard[] | null) =>
  listed?.some(({ displayName }) => displayName === name) ? copyName(name) : name

type DashboardsRPC = ExtractAtomValue<typeof dashboardsRPCAtom>
type NewDashboard = { displayName: string; description?: string; defaultTimeRange?: TimeRangePreset }

// Creates a dashboard and fills it. One that can't be filled is deleted again. The caller's headers go on every call,
// since the workspace can move to another project meanwhile.
const createFilled = async (
  dashboardsRPC: DashboardsRPC,
  headers: Record<string, string>,
  fields: NewDashboard,
  fill: (id: string) => Promise<unknown>,
) => {
  const { dashboard } = await dashboardsRPC.create(fields, { headers })
  if (!dashboard) throw noDashboard('create')
  try {
    await fill(dashboard.id)
  } catch (err) {
    try {
      await dashboardsRPC.delete(create(DashboardsServiceDeleteRequestSchema, { id: dashboard.id }), { headers })
    } catch (deleteErr) {
      console.error('Failed to delete the empty dashboard:', deleteErr)
      reportError(deleteErr)
    }
    throw err
  }
  return dashboard
}

export type AddTarget = Dashboard | { newName: string; defaultTimeRange: TimeRangePreset }
type AddToDashboard = {
  target: AddTarget
  tile: DashboardTileInput
  feature: Parameters<typeof trackFeature>[0]
}

export const addToDashboardAtom = atom(null, async (get, set, { target, tile, feature }: AddToDashboard) => {
  const headers = get(projectHeaderAtom)
  if (!headers) throw noProject()
  const dashboardsRPC = get(dashboardsRPCAtom)
  const add = (dashboardId: string) =>
    dashboardsRPC.addTiles(create(DashboardsServiceAddTilesRequestSchema, { dashboardId, tiles: [tile] }), { headers })
  try {
    let dashboard: Dashboard
    if ('newName' in target) {
      const fields = { displayName: dashboardName(target.newName), defaultTimeRange: target.defaultTimeRange }
      dashboard = await createFilled(dashboardsRPC, headers, fields, add)
      trackFeature({ featureId: 'dashboard.create', featureName: 'New dashboard' })
    } else {
      await add(target.id)
      dashboard = target
    }
    trackFeature(feature)
    return dashboard
  } finally {
    void set(fetchDashboardsAtom)
  }
})

// Saves a copy as a dashboard of its own. Sharing stays off, as a new dashboard has it.
const saveCopy = (
  dashboardsRPC: DashboardsRPC,
  headers: Record<string, string>,
  copy: DashboardsServiceUpsertRequest,
) => {
  const { displayName, description } = copy
  return createFilled(dashboardsRPC, headers, { displayName, description }, id => {
    copy.id = id
    return dashboardsRPC.upsert(copy, { headers })
  })
}

// Reads the dashboard again, since the page's copy can be older than what is saved.
export const duplicateDashboardAtom = atom(null, async (get, set, id: string) => {
  const headers = get(projectHeaderAtom)
  if (!headers) throw noProject()
  const dashboardsRPC = get(dashboardsRPCAtom)
  try {
    const { dashboard: source } = await dashboardsRPC.get({ id }, { headers })
    if (!source) throw noDashboard('get')
    const copy = copyOfDashboard(source)
    copy.displayName = copyName(copy.displayName)
    const duplicate = await saveCopy(dashboardsRPC, headers, copy)
    trackFeature({ featureId: 'dashboard.duplicate', featureName: 'Duplicate dashboard' })
    return duplicate
  } finally {
    void set(fetchDashboardsAtom)
  }
})

type CreateCopied = {
  feature: Parameters<typeof trackFeature>[0]
  // How many names were swapped for the project's own.
  matched?: number
  projectId: string
}

// The project can be another than the open one.
export const createCopiedAtom = atom(
  null,
  async (get, set, copy: DashboardsServiceUpsertRequest, { feature, matched = 0, projectId }: CreateCopied) => {
    try {
      const dashboard = await saveCopy(get(dashboardsRPCAtom), { 'x-project-id': projectId }, copy)
      trackFeature(feature, { tiles: copy.tiles.length, matched })
      return dashboard
    } finally {
      if (get(activeProjectAtom)?.id === projectId) void set(fetchDashboardsAtom)
    }
  },
)
