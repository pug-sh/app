import { create } from '@bufbuild/protobuf'
import { cloneLayout, type LayoutItem, moveElement, verticalCompactor } from 'react-grid-layout/core'
import {
  type Dashboard,
  type DashboardTile,
  type DashboardTileInput,
  GridPositionSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { TILE_MIN_H } from './constants'
import { appendDraftTile, tilePosition } from './draft-state'
import { isKpiTile, isUnreadableTile } from './tile-settings'

// Positions are stored in the API's 72 columns, which every dashboard and server reads; the editor draws them on 12.
export const STORED_GRID_COLUMNS = 72
export const DISPLAY_GRID_COLUMNS = 12
export const GRID_UNIT_SCALE = STORED_GRID_COLUMNS / DISPLAY_GRID_COLUMNS
export const GRID_MIN_WIDTH = 2

type Position = Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'>

export const storedPositionToDisplay = ({ x, y, w, h }: Position): Position => {
  const displayX = Math.max(0, Math.min(DISPLAY_GRID_COLUMNS - 1, Math.round(x / GRID_UNIT_SCALE)))
  const storedRight = Math.max(x + 1, x + w)
  const displayRight = Math.max(displayX + 1, Math.min(DISPLAY_GRID_COLUMNS, Math.round(storedRight / GRID_UNIT_SCALE)))

  return { x: displayX, y, w: displayRight - displayX, h }
}

export const displayPositionToStored = ({ x, y, w, h }: Position): Position => ({
  x: x * GRID_UNIT_SCALE,
  y,
  w: w * GRID_UNIT_SCALE,
  h,
})

// Min heights in fine rows (~18px each): a chart needs real height, a KPI or a text tile less. One the server can't read
// may be a KPI, and a drag stores each tile at the height it is drawn.
const KPI_MIN_H = 9
export const getTileMinHeight = (tile: DashboardTile) => {
  if (tile.content.case === 'markdown' || isUnreadableTile(tile)) return TILE_MIN_H
  return isKpiTile(tile) ? KPI_MIN_H : 15
}

// The grid's items from each tile's stored position. Min width/height come from the tile kind, not storage, so a
// tile whose kind min shrank (e.g. a KPI tile) can still be resized down past a stale min.
export const layoutForTiles = (tiles: readonly DashboardTile[]): LayoutItem[] =>
  tiles.map(tile => {
    const pos = storedPositionToDisplay(tilePosition(tile))
    const minH = getTileMinHeight(tile)
    return {
      i: tile.id,
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: Math.max(pos.h, minH),
      minW: GRID_MIN_WIDTH,
      minH,
      static: false,
    }
  })

// verticalCompactor moves the items it's given, so it gets copies.
const compact = (items: readonly LayoutItem[]) => [
  ...verticalCompactor.compact(cloneLayout(items), DISPLAY_GRID_COLUMNS),
]

// The board as the grid draws it: every tile risen as far as the tiles above it allow.
export const drawnLayout = (tiles: readonly DashboardTile[]) => compact(layoutForTiles(tiles))

const overlapsColumns = (a: Position, b: Position) => a.x < b.x + b.w && b.x < a.x + a.w
const overlapsRows = (a: Position, b: Position) => a.y < b.y + b.h && b.y < a.y + a.h

export type Nudge = 'left' | 'right' | 'up' | 'down'

// A step of the arrow keys. The board packs upward, so a row step passes the nearest tile above or below; a column
// step moves one column, or swaps places with the tile beside it.
export const nudgeTile = (items: readonly LayoutItem[], tileId: string, nudge: Nudge) => {
  const tile = items.find(item => item.i === tileId)
  if (!tile) return null
  const others = items.filter(item => item !== tile)
  const place = (moves: ReadonlyMap<string, Partial<Position>>) =>
    compact(items.map(item => ({ ...item, ...moves.get(item.i) })))

  if (nudge === 'up' || nudge === 'down') {
    const up = nudge === 'up'
    const near = others
      .filter(item => overlapsColumns(item, tile) && (up ? item.y + item.h <= tile.y : item.y >= tile.y + tile.h))
      .sort((p, q) => (up ? q.y + q.h - (p.y + p.h) : p.y - q.y))[0]
    if (!near) return null
    // As a drag to just past it: what the tile lands on makes way, and the board packs the rest. Trading places
    // instead broke rows of other widths apart.
    const layout = cloneLayout(items)
    const moving = layout.find(item => item.i === tileId) as LayoutItem
    const y = up ? near.y : near.y + near.h
    return compact(moveElement(layout, moving, moving.x, y, true, false, 'vertical', DISPLAY_GRID_COLUMNS))
  }

  const step = nudge === 'right' ? 1 : -1
  const x = tile.x + step
  if (x < 0 || x + tile.w > DISPLAY_GRID_COLUMNS) return null
  const shifted = { ...tile, x }
  const beside = others.find(item => overlapsRows(item, tile) && overlapsColumns(item, shifted))
  if (!beside) return place(new Map([[tile.i, { x }]]))
  const left = Math.min(tile.x, beside.x)
  const [first, second] = step > 0 ? [beside, tile] : [tile, beside]
  return place(
    new Map([
      [first.i, { x: left }],
      [second.i, { x: left + first.w }],
    ]),
  )
}

// A tile's new width or height. It keeps its left edge where the board has room for it, and what it covers moves below
// it, as on a drag.
export const resizeTile = (items: readonly LayoutItem[], tileId: string, size: Partial<Pick<Position, 'w' | 'h'>>) => {
  const tile = items.find(item => item.i === tileId)
  if (!tile) return null
  const w = Math.min(DISPLAY_GRID_COLUMNS, Math.max(tile.minW ?? GRID_MIN_WIDTH, size.w ?? tile.w))
  const h = Math.max(tile.minH ?? 1, size.h ?? tile.h)
  if (w === tile.w && h === tile.h) return null
  const resized = { ...tile, x: Math.min(tile.x, DISPLAY_GRID_COLUMNS - w), w, h }
  let layout = cloneLayout(items.map(item => (item === tile ? resized : item)))
  const covered = layout.filter(
    item => item.i !== tile.i && overlapsColumns(item, resized) && overlapsRows(item, resized),
  )
  for (const item of covered) {
    layout = moveElement(layout, item, item.x, resized.y + resized.h, true, false, 'vertical', DISPLAY_GRID_COLUMNS)
  }
  return compact(layout)
}

const columnsFrom = (preferred: number[]) => [
  ...new Set([...preferred, ...Array.from({ length: DISPLAY_GRID_COLUMNS }, (_, x) => x)]),
]

// Where a new tile goes: in the row of the tile it came from when that row has room, else into room in the last row.
// None means below every tile. Room counts only where the tile would stay, not rise as the board packs.
export const placeNewTile = (
  items: readonly LayoutItem[],
  size: Pick<Position, 'w' | 'h'>,
  besideId?: string | null,
): Pick<Position, 'x' | 'y'> | null => {
  const fits = (x: number, y: number) => {
    const spot = { x, y, w: size.w, h: size.h }
    if (x < 0 || x + size.w > DISPLAY_GRID_COLUMNS) return false
    if (items.some(item => overlapsColumns(item, spot) && overlapsRows(item, spot))) return false
    return y === 0 || items.some(item => overlapsColumns(item, spot) && item.y + item.h === y)
  }
  const beside = besideId ? items.find(item => item.i === besideId) : undefined
  if (beside) {
    const x = columnsFrom([beside.x + beside.w, beside.x - size.w]).find(x => fits(x, beside.y))
    if (x !== undefined) return { x, y: beside.y }
  }
  if (items.length === 0) return null
  const lastRow = Math.max(...items.map(item => item.y))
  const x = columnsFrom([]).find(x => fits(x, lastRow))
  return x === undefined ? null : { x, y: lastRow }
}

// A tile added to the draft where placeNewTile finds room, every other tile at the row it's drawn on so the board packs
// as it did. With no room it goes below every tile.
export const addPlacedTile = (dashboard: Dashboard, input: DashboardTileInput, besideId?: string | null) => {
  const appended = appendDraftTile(dashboard, input)
  const added = appended.tiles.at(-1)
  if (!added) return appended
  const drawn = drawnLayout(dashboard.tiles)
  const [size] = layoutForTiles([added])
  const spot = size ? placeNewTile(drawn, size, besideId) : null
  if (!spot) return appended
  const rows = new Map(drawn.map(item => [item.i, item.y]))
  return {
    ...appended,
    tiles: appended.tiles.map(tile => {
      const { x, y, w, h } = tilePosition(tile)
      // An old position's width can round to another at another column, so the new tile keeps the one it was placed at.
      const at =
        tile === added
          ? { x: spot.x * GRID_UNIT_SCALE, y: spot.y, w: size.w * GRID_UNIT_SCALE }
          : { x, y: rows.get(tile.id) ?? y, w }
      if (at.x === x && at.y === y && at.w === w) return tile
      return { ...tile, position: create(GridPositionSchema, { ...at, h }) }
    }),
  }
}
