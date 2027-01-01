import { clone, create, equals } from '@bufbuild/protobuf'
import {
  type Dashboard,
  DashboardSchema,
  type DashboardTile,
  type DashboardTileInput,
  DashboardTileSchema,
  type GridPosition,
  GridPositionSchema,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { withNeededBots } from '@/lib/crawlers'
import type { Saved } from '@/lib/saved-events'
import type { StoredDraft } from './draft-storage'
import { isUnreadableTile } from './tile-settings'

export const cloneForDraft = (source: Dashboard): Dashboard => clone(DashboardSchema, source)

// When the dashboard last changed, which is also what the server checks a save against. Comparing whole dashboards finds
// changes that aren't there: tiles saved together share a create time, so List and Get can order them differently.
export const dashboardVersion = ({ updateTime }: Dashboard) =>
  updateTime ? updateTime.seconds * 1_000_000_000n + BigInt(updateTime.nanos) : 0n

const unreadableTiles = ({ tiles }: Dashboard) =>
  tiles
    .filter(isUnreadableTile)
    .map(tile => tile.id)
    .sort()
    .join()

// Whether an answer replaces a copy: one of a newer version does, and one of the same version with other tiles
// unreadable. A release of the server changes which tiles it can read, without a save.
export const replacesCopy = (answer: Dashboard, copy: Dashboard) => {
  const [answered, copied] = [dashboardVersion(answer), dashboardVersion(copy)]
  return answered > copied || (answered === copied && unreadableTiles(answer) !== unreadableTiles(copy))
}

const DEFAULT_POSITION = { x: 0, y: 0, w: 36, h: 18 }

// A tile's grid position in fine-grid units. The single read path for tile
// placement; falls back to a default for any tile that lacks a position.
export const tilePosition = (tile: DashboardTile): GridPosition =>
  tile.position ?? create(GridPositionSchema, DEFAULT_POSITION)

export const patchTile = (dashboard: Dashboard, tileId: string, patch: Partial<DashboardTile>): Dashboard => ({
  ...dashboard,
  tiles: dashboard.tiles.map(tile => (tile.id === tileId ? ({ ...tile, ...patch } as DashboardTile) : tile)),
})

const specOf = (tile: DashboardTile | undefined) =>
  tile?.content.case === 'insight' ? tile.content.value.spec : undefined

// A draft that Undo or Redo brings back, with the bots that its tiles need. A tile's settings add them where it was saved
// without (see DataTab), but that is no step, and they can be closed by now. A tile that asks the same as in the current
// draft stays as it is: nobody may have opened it.
export const keepBots = (draft: Dashboard, current: Dashboard, saved: Saved): Dashboard => {
  const tiles = draft.tiles.map(tile => {
    const spec = specOf(tile)
    const now = specOf(current.tiles.find(({ id }) => id === tile.id))
    if (!spec || !now || equals(InsightQuerySpecSchema, spec, now)) return tile
    const value = create(InsightTileContentSchema, { spec: withNeededBots(spec, saved) })
    return { ...tile, content: { case: 'insight' as const, value } }
  })
  return { ...draft, tiles }
}

// A draft on a server that reads other tiles than the one it began on: with a chart in it that this server doesn't know,
// the whole save would be refused. Such a tile is taken as saved, with the draft's name, description and place.
export const syncUnreadable = (draft: Dashboard, saved: Dashboard): Dashboard => {
  const savedTiles = new Map(saved.tiles.map(tile => [tile.id, tile]))
  const tiles = draft.tiles.map(tile => {
    const savedTile = savedTiles.get(tile.id)
    if (!savedTile || isUnreadableTile(savedTile) === isUnreadableTile(tile)) return tile
    const { displayName, description, position } = tile
    return { ...savedTile, displayName, description, position }
  })
  return { ...draft, tiles }
}

// All that `syncUnreadable` takes from the saved tile.
const chartOf = (tile: DashboardTile): DashboardTile => ({
  ...tile,
  displayName: '',
  description: '',
  position: undefined,
})

// Whether `syncUnreadable` would drop a change the draft made to a chart. Never against an older copy, which is about
// to be read again.
export const losesChange = ({ draft, viewSnapshot }: StoredDraft, saved: Dashboard) => {
  if (dashboardVersion(saved) < dashboardVersion(viewSnapshot)) return false
  return saved.tiles.filter(isUnreadableTile).some(({ id }) => {
    const [before, after] = [viewSnapshot, draft].map(({ tiles }) => tiles.find(tile => tile.id === id))
    return !!before && !!after && !equals(DashboardTileSchema, chartOf(before), chartOf(after))
  })
}

// A local id lets the tile's settings address it before a save assigns the real one.
const draftTile = (dashboard: Dashboard, input: DashboardTileInput, y: number) => {
  const { x, w, h } = input.position ?? create(GridPositionSchema, DEFAULT_POSITION)
  return create(DashboardTileSchema, {
    id: `draft-${Math.random().toString(36).slice(2, 10)}`,
    dashboardId: dashboard.id,
    displayName: input.displayName,
    description: input.description,
    content: input.content,
    position: create(GridPositionSchema, { x, y, w, h }),
    viewMode: input.viewMode,
    compare: input.compare,
    thresholds: input.thresholds,
    header: input.header,
    visualization: input.visualization,
  })
}

// Below the lowest tile, leaving a one-track gap unless the board is empty.
const rowBelow = ({ tiles }: Dashboard) => {
  if (tiles.length === 0) return 0
  return 1 + tiles.reduce((max, tile) => Math.max(max, tilePosition(tile).y + tilePosition(tile).h), 0)
}

// Append a new tile built from a template or duplicate, below every other. x stays at the template's column so new
// tiles stack cleanly.
export const appendDraftTile = (dashboard: Dashboard, input: DashboardTileInput): Dashboard => ({
  ...dashboard,
  tiles: [...dashboard.tiles, draftTile(dashboard, input, rowBelow(dashboard))],
})

// Several at once, below every other and arranged among themselves as they were.
export const appendDraftTiles = (dashboard: Dashboard, inputs: readonly DashboardTileInput[]): Dashboard => {
  const below = rowBelow(dashboard)
  const added = inputs.map(input => draftTile(dashboard, input, below + (input.position?.y ?? 0)))
  return { ...dashboard, tiles: [...dashboard.tiles, ...added] }
}

// A tile placed on a row line: everything from that line down moves below it. The line is read off the drawn,
// compacted board, so each tile takes the row it's drawn on before anything moves.
export const insertDraftTile = (
  dashboard: Dashboard,
  input: DashboardTileInput,
  at: number,
  drawnRows: ReadonlyMap<string, number>,
): Dashboard => {
  const appended = appendDraftTile(dashboard, input)
  const added = appended.tiles.at(-1)
  if (!added) return appended
  const height = tilePosition(added).h
  return {
    ...appended,
    tiles: appended.tiles.map(tile => {
      const position = tilePosition(tile)
      const y = tile === added ? at : (drawnRows.get(tile.id) ?? position.y)
      const moved = tile === added || y < at ? y : y + height
      if (moved === position.y) return tile
      return {
        ...tile,
        position: create(GridPositionSchema, { x: position.x, y: moved, w: position.w, h: position.h }),
      }
    }),
  }
}

export const removeDraftTile = (dashboard: Dashboard, tileId: string): Dashboard => ({
  ...dashboard,
  tiles: dashboard.tiles.filter(tile => tile.id !== tileId),
})

export type DashboardMetaPatch = Partial<
  Pick<Dashboard, 'displayName' | 'description' | 'defaultTimeRange' | 'defaultGranularity'>
>

export const patchDashboardMetadata = (dashboard: Dashboard, patch: DashboardMetaPatch): Dashboard => ({
  ...dashboard,
  ...patch,
})

const unplaced = (tile: DashboardTile): DashboardTile => ({ ...tile, position: undefined })

// The board compacts upward, so a layout is its tiles' order and sizes as drawn: each tile, in stored order, rises to
// the lowest bottom above it in its columns. A tile added or removed, or a stored gap, then moves nothing drawn.
const arrangement = (tiles: readonly DashboardTile[], kept: ReadonlySet<string>) => {
  const drawn: { id: string; x: number; y: number; w: number; h: number }[] = []
  const stored = tiles
    .filter(tile => kept.has(tile.id))
    .map(tile => {
      const { x, y, w, h } = tilePosition(tile)
      return { id: tile.id, x, y, w, h }
    })
    .sort((p, q) => p.y - q.y || p.x - q.x)
  for (const p of stored) {
    const above = drawn.filter(q => q.x < p.x + p.w && p.x < q.x + q.w).map(q => q.y + q.h)
    drawn.push({ ...p, y: Math.max(0, ...above) })
  }
  return drawn
    .sort((p, q) => p.y - q.y || p.x - q.x)
    .map(p => `${p.id}:${p.x}:${p.w}:${p.h}`)
    .join(' ')
}

// One per changed field or tile, plus one for the whole layout: a drag also moves every tile it pushes aside.
export const countDashboardChanges = (a: Dashboard, b: Dashboard): number => {
  let count = 0
  // A patched draft is a spread, which drops the defaults an unset field reads from the message's prototype.
  if ((a.displayName ?? '') !== (b.displayName ?? '')) count++
  if ((a.description ?? '') !== (b.description ?? '')) count++
  if ((a.defaultTimeRange ?? 0) !== (b.defaultTimeRange ?? 0)) count++
  if ((a.defaultGranularity ?? 0) !== (b.defaultGranularity ?? 0)) count++
  const aById = new Map(a.tiles.map(tile => [tile.id, tile]))
  const bById = new Map(b.tiles.map(tile => [tile.id, tile]))
  for (const id of new Set([...aById.keys(), ...bById.keys()])) {
    const left = aById.get(id)
    const right = bById.get(id)
    if (!left || !right) {
      count++
      continue
    }
    if (!equals(DashboardTileSchema, unplaced(left), unplaced(right))) count++
  }
  const kept = new Set(a.tiles.filter(tile => bById.has(tile.id)).map(tile => tile.id))
  return arrangement(a.tiles, kept) === arrangement(b.tiles, kept) ? count : count + 1
}
