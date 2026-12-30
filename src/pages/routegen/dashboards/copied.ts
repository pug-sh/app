import { clone, create, fromJson, type JsonValue, toJson } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  type Dashboard,
  type DashboardsServiceUpsertRequest,
  DashboardsServiceUpsertRequestSchema,
  type DashboardTile,
  type DashboardTileInput,
  DashboardTileInputSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { maxLength } from '@/lib/query-limits'
import { loadValidator } from '@/network/load-validator'
import { untitledDashboard, untitledTile } from './constants'
import { buildDuplicateTileInput } from './duplicate-tile'
import { isUnreadableTile } from './tile-settings'
import { buildUpsertRequest, unsavableTile } from './upsert-dashboard'

// What an export file and the clipboard hold: what a save would send, with its IDs blanked. A save never holds the
// share link. A copied tile is a dashboard of one. Only the clipboard names the project, whose own names need no
// matching.
export type Copied = { dashboard: DashboardsServiceUpsertRequest; projectId?: string }

const TYPE = 'pug-dashboard'
const VERSION = 1

// What the server would refuse to save again, with what to fix in it. Shown as it is, and not reported.
export class CopyRefused extends Error {}

// What is saved can be older than a limit, so it is checked as an edit is.
const refuseUnsavable = (tiles: DashboardTile[]) => {
  const unsavable = unsavableTile({ tiles })
  if (unsavable) throw new CopyRefused(unsavable.error)
}

export const copyOfDashboard = (dashboard: Dashboard) => {
  refuseUnsavable(dashboard.tiles)
  const unreadable = dashboard.tiles.find(isUnreadableTile)
  if (unreadable) {
    const name = unreadable.displayName.trim() || untitledTile()
    throw new CopyRefused(t`This dashboard can't be copied right now, because ${name} can't be shown.`)
  }
  return buildUpsertRequest({
    ...dashboard,
    id: '',
    displayName: dashboard.displayName.trim() || untitledDashboard(),
    tiles: dashboard.tiles.map(tile => ({ ...tile, id: '' })),
  })
}

export const copyOfTile = (tile: DashboardTile) => {
  refuseUnsavable([tile])
  if (isUnreadableTile(tile)) {
    const name = tile.displayName.trim() || untitledTile()
    throw new CopyRefused(t`${name} can't be copied right now, because it can't be shown.`)
  }
  const input = buildDuplicateTileInput(tile)
  if (input.position) Object.assign(input.position, { x: 0, y: 0 })
  return create(DashboardsServiceUpsertRequestSchema, {
    displayName: tile.displayName.trim() || untitledDashboard(),
    tiles: [input],
  })
}

export const writeCopied = ({ dashboard, projectId }: Copied) =>
  JSON.stringify(
    {
      type: TYPE,
      version: VERSION,
      projectId,
      dashboard: toJson(DashboardsServiceUpsertRequestSchema, dashboard),
    },
    null,
    2,
  )

const parse = (text: string): { type?: unknown; version?: unknown; projectId?: unknown; dashboard?: JsonValue } => {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

export const isCopied = (text: string) => parse(text).type === TYPE

// `foreign` is any other text. `unreadable` is one of ours with something this build doesn't know, which is refused
// whole: a chart without a setting nobody mentioned would look right and be wrong.
export const readCopied = async (text: string): Promise<Copied | 'foreign' | 'unreadable'> => {
  const { type, version, projectId, dashboard: stored } = parse(text)
  if (type !== TYPE) return 'foreign'
  try {
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
    if (version !== VERSION) throw new Error(`Version ${version} of the format`)
    const dashboard = fromJson(DashboardsServiceUpsertRequestSchema, stored ?? null)
    dashboard.id = ''
    dashboard.expectedUpdateTime = undefined
    dashboard.displayName = dashboard.displayName.trim() || untitledDashboard()
    for (const tile of dashboard.tiles) tile.id = ''
    dashboard.tiles = withFreeNames(dashboard.tiles)
    // A save needs an ID, which the new dashboard will have.
    const saved = { ...dashboard, id: 'new' }
    const checked = (await loadValidator())?.validate(DashboardsServiceUpsertRequestSchema, saved)
    if (checked && checked.kind !== 'valid') throw checked.error
    return { dashboard, projectId: typeof projectId === 'string' ? projectId : undefined }
  } catch (err) {
    console.error('Failed to read a copied dashboard:', err)
    return 'unreadable'
  }
}

const MAX_NAME_LENGTH = maxLength(DashboardTileInputSchema.field.displayName) ?? Infinity

// The server refuses two tiles of one name on a dashboard, whatever their case. A taken name is numbered, as the server
// numbers it where it adds a tile by itself.
export const withFreeNames = (tiles: readonly DashboardTileInput[], taken: readonly string[] = []) => {
  const used = new Set(taken.map(name => name.toLowerCase()))
  return tiles.map(tile => {
    const named = clone(DashboardTileInputSchema, tile)
    for (let n = 2; named.displayName && used.has(named.displayName.toLowerCase()); n++) {
      const suffix = ` (${n})`
      named.displayName = [...tile.displayName].slice(0, MAX_NAME_LENGTH - suffix.length).join('') + suffix
    }
    used.add(named.displayName.toLowerCase())
    return named
  })
}
