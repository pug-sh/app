import { t } from '@lingui/core/macro'
import { atom, type Getter } from 'jotai'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import type {
  Dashboard,
  DashboardsServiceUpsertRequest,
  DashboardTile,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { dashboardsRPCAtom, insightsRPCAtom, savedEventsRPCAtom } from '@/api/rpc'
import { savedEventsAtom } from '@/data/saved-events.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { fetchSchemaForKind } from '@/hooks/use-global-filter-schema'
import { downloadBlob } from '@/lib/capture-chart'
import { withMod } from '@/lib/shortcut-keys'
import { slugify } from '@/lib/slugify'
import { untitledTile } from './constants'
import { type Copied, CopyRefused, copyOfDashboard, copyOfTile, readCopied, savedNamesIn, writeCopied } from './copied'
import { freeDashboardName } from './dashboard.atoms'
import { type Match, missingNames, savedKindsIn, suggestMatches, type UsedName } from './names'

const sayFailed = (err: unknown) => {
  if (err instanceof CopyRefused) {
    toast.error(err.message)
    return
  }
  // A page on plain http, localhost aside, has no clipboard to write to, and a browser can refuse it on any other.
  console.error('Copy failed:', err)
  toast.error(t`Copy failed. Export the dashboard as a template instead.`)
}

// As far as this project's saved events are known. Whoever offers a copy asks for them beforehand.
const namesIn = (get: Getter, dashboard: DashboardsServiceUpsertRequest) =>
  savedNamesIn(dashboard, get(savedEventsAtom)?.events)

const forClipboard = (get: Getter, dashboard: DashboardsServiceUpsertRequest) =>
  writeCopied({ dashboard, projectId: get(activeProjectAtom)?.id, savedNames: namesIn(get, dashboard) })

// Safari lets a page write only as a key or a button is pressed, so nothing is awaited before it.
export const copyTileAtom = atom(null, async (get, _set, tile: DashboardTile) => {
  try {
    await navigator.clipboard.writeText(forClipboard(get, copyOfTile(tile)))
  } catch (err) {
    sayFailed(err)
    return
  }
  trackFeature({ featureId: 'dashboard.tile_copy_clipboard', featureName: 'Copy tile' })
  const name = tile.displayName.trim() || untitledTile()
  const keys = withMod('V')
  toast.success(t`Copied ${name}`, { description: t`Press ${keys} on any dashboard to paste it.` })
})

export const copyDashboardAtom = atom(null, async (get, _set, source: Dashboard) => {
  let name: string
  try {
    const dashboard = copyOfDashboard(source)
    name = dashboard.displayName
    await navigator.clipboard.writeText(forClipboard(get, dashboard))
  } catch (err) {
    sayFailed(err)
    return
  }
  trackFeature({ featureId: 'dashboard.copy', featureName: 'Copy dashboard' })
  const keys = withMod('V')
  toast.success(t`Copied ${name}`, {
    description: t`Press ${keys} on the Dashboards page of any project to paste it.`,
  })
})

export const exportDashboardAtom = atom(null, (get, _set, source: Dashboard) => {
  try {
    const dashboard = copyOfDashboard(source)
    const text = writeCopied({ dashboard, savedNames: namesIn(get, dashboard) })
    const file = new Blob([text], { type: 'application/json' })
    downloadBlob(file, `${slugify(dashboard.displayName) || 'dashboard'}.json`)
  } catch (err) {
    if (!(err instanceof CopyRefused)) throw err
    toast.error(err.message)
    return
  }
  trackFeature({ featureId: 'dashboard.export', featureName: 'Export dashboard as template' })
})

// Something copied or exported, on its way into this project. `missing` are the names in it that the project has never
// sent, and `matches` what to use for them: at first those written almost the same.
export type Incoming = {
  from: 'clipboard' | 'file' | 'project'
  dashboard: DashboardsServiceUpsertRequest
  missing: readonly UsedName[]
  matches: ReadonlyMap<string, Match>
  // Null where nothing had to be looked up.
  schema: GetFilterSchemaResponse | null
  // The project's saved events, looked up only for a copy that has some.
  saved: readonly SavedEvent[]
}

// What still waits as the first save of a new dashboard moves it to a page of its own.
export const handedOverAtom = atom<{ dashboardId: string; incoming: Incoming } | null>(null)

// On its way to the project it is for, whose Dashboards page asks about the names.
export const arrivingAtom = atom<{ projectId: string; incoming: Incoming } | null>(null)

const lookUpNames = async (
  get: Getter,
  { from, dashboard, savedNames }: Pick<Incoming, 'from'> & Pick<Copied, 'dashboard' | 'savedNames'>,
  headers: Record<string, string>,
): Promise<Incoming> => {
  const listSaved = async () => {
    if (savedKindsIn(dashboard.tiles).length === 0) return []
    return (await get(savedEventsRPCAtom).list({ showDeleted: true }, { headers })).savedEvents
  }
  const [schema, saved] = await Promise.all([
    // Asked again after a failure, which is what trying again is for.
    fetchSchemaForKind('', get(insightsRPCAtom), headers, { force: true }),
    listSaved(),
  ])
  const missing = missingNames(dashboard.tiles, schema, saved, savedNames)
  return { from, dashboard, missing, matches: suggestMatches(missing, schema, saved), schema, saved }
}

export const receiveAtom = atom(null, async (get, _set, text: string, from: Incoming['from']) => {
  const copied = await readCopied(text)
  if (typeof copied === 'string') return copied
  const { dashboard, projectId, savedNames } = copied
  const headers = get(projectHeaderAtom)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!headers) throw new Error('No active project')
  if (projectId === headers['x-project-id']) {
    return { from, dashboard, missing: [], matches: new Map(), schema: null, saved: [] } satisfies Incoming
  }
  return lookUpNames(get, { from, dashboard, savedNames }, headers)
})

// oxlint-disable-next-line lingui/no-unlocalized-strings -- our analytics stay English
export const COPY_TO_PROJECT = { featureId: 'dashboard.copy_to_project', featureName: 'Copy dashboard to project' }

export const prepareForProjectAtom = atom(
  null,
  async (get, _set, dashboard: DashboardsServiceUpsertRequest, projectId: string) => {
    const headers = { 'x-project-id': projectId }
    const savedNames = namesIn(get, dashboard)
    const [incoming, { dashboards }] = await Promise.all([
      lookUpNames(get, { from: 'project', dashboard, savedNames }, headers),
      get(dashboardsRPCAtom).list({}, { headers }),
    ])
    dashboard.displayName = freeDashboardName(dashboard.displayName, dashboards)
    return incoming
  },
)
