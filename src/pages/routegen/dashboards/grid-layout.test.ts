import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  DashboardSchema,
  DashboardTileInputSchema,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  addPlacedTile,
  DISPLAY_GRID_COLUMNS,
  displayPositionToStored,
  layoutForTiles,
  nudgeTile,
  placeNewTile,
  resizeTile,
  storedPositionToDisplay,
} from './grid-layout'

describe('dashboard grid coordinates', () => {
  it('maps canonical dashboard widths onto a 12-column grid', () => {
    expect(storedPositionToDisplay({ x: 0, y: 3, w: 36, h: 18 })).toEqual({ x: 0, y: 3, w: 6, h: 18 })
    expect(storedPositionToDisplay({ x: 36, y: 3, w: 36, h: 18 })).toEqual({ x: 6, y: 3, w: 6, h: 18 })
  })

  it('rounds legacy fine-grid positions and keeps them within the display grid', () => {
    const result = storedPositionToDisplay({ x: 68, y: 4, w: 12, h: 9 })
    expect(result).toEqual({ x: 11, y: 4, w: 1, h: 9 })
    expect(result.x + result.w).toBeLessThanOrEqual(DISPLAY_GRID_COLUMNS)
  })

  it('writes edited positions back in the existing 72-unit storage format', () => {
    expect(displayPositionToStored({ x: 3, y: 7, w: 4, h: 15 })).toEqual({ x: 18, y: 7, w: 24, h: 15 })
  })
})

it('gives a chart the height it needs, one that was a number before too', () => {
  const low = (insightType: InsightType, viewMode: DashboardTileViewMode) =>
    create(DashboardTileSchema, {
      viewMode,
      position: { x: 0, y: 0, w: 18, h: 9 },
      content: { case: 'insight', value: { spec: { insightType } } },
    })
  const tiles = [
    low(InsightType.TRENDS, DashboardTileViewMode.KPI),
    low(InsightType.TRENDS, DashboardTileViewMode.LINE),
    low(InsightType.FUNNEL, DashboardTileViewMode.KPI),
  ]
  expect(layoutForTiles(tiles).map(({ h, minH }) => [h, minH])).toEqual([
    [9, 9],
    [15, 15],
    [15, 15],
  ])
})

// It may be a number, and a drag stores every tile at the height the grid gives it.
it("leaves a tile the server can't read as low as a number", () => {
  const unreadable = create(DashboardTileSchema, {
    position: { x: 0, y: 0, w: 18, h: 9 },
    content: { case: 'unreadable', value: {} },
  })
  expect(layoutForTiles([unreadable])).toMatchObject([{ h: 9, minH: 9 }])
})

const at = (i: string, x: number, y: number, w: number, h: number) => ({ i, x, y, w, h })
const spots = (items: readonly { i: string; x: number; y: number; w: number; h: number }[] | null) =>
  Object.fromEntries((items ?? []).map(({ i, x, y, w, h }) => [i, [x, y, w, h]]))

// Two half-width tiles over a full-width one.
const board = [at('A', 0, 0, 6, 10), at('B', 6, 0, 6, 10), at('C', 0, 10, 12, 8)]

describe('moving a tile with the arrow keys', () => {
  it('passes the tile above or below it, where one row down would only pack back up', () => {
    expect(spots(nudgeTile(board, 'C', 'up'))).toEqual({ A: [0, 8, 6, 10], B: [6, 8, 6, 10], C: [0, 0, 12, 8] })
    const down = nudgeTile(board, 'A', 'down')
    expect(spots(down)).toEqual({ A: [0, 18, 6, 10], B: [6, 0, 6, 10], C: [0, 10, 12, 8] })
    expect(spots(nudgeTile(down ?? [], 'A', 'up'))).toEqual(spots(board))
    expect(nudgeTile(board, 'A', 'up')).toBeNull()
    expect(nudgeTile(board, 'C', 'down')).toBeNull()
  })

  it('passes only the nearest tile above', () => {
    const stack = [at('A', 0, 0, 12, 10), at('B', 0, 10, 12, 10), at('C', 0, 20, 12, 10)]
    expect(spots(nudgeTile(stack, 'C', 'up'))).toEqual({ A: [0, 0, 12, 10], C: [0, 10, 12, 10], B: [0, 20, 12, 10] })
  })

  it('stops at the edge of the board', () => {
    expect(nudgeTile([at('A', 8, 0, 4, 10)], 'A', 'right')).toBeNull()
  })

  // A chart and a note over four KPIs: the note's column meets two of them.
  it('passes the tile below as a drag would, rather than trading places with it', () => {
    const kpis = [at('K1', 0, 25, 3, 15), at('K2', 3, 25, 3, 15), at('K3', 6, 25, 3, 15), at('K4', 9, 25, 3, 15)]
    const shop = [at('R', 0, 0, 8, 25), at('M', 8, 0, 4, 25), ...kpis, at('Map', 0, 40, 8, 15), at('P', 8, 40, 4, 15)]
    expect(spots(nudgeTile(shop, 'M', 'down'))).toEqual({
      ...spots(shop),
      K4: [9, 0, 3, 15],
      M: [8, 40, 4, 25],
      P: [8, 65, 4, 15],
    })
  })

  it('moves a column into room, and swaps with the tile beside it where there is none', () => {
    const row = [at('A', 0, 0, 4, 10), at('B', 4, 0, 4, 10)]
    expect(spots(nudgeTile(row, 'B', 'right'))).toEqual({ A: [0, 0, 4, 10], B: [5, 0, 4, 10] })
    expect(spots(nudgeTile(row, 'A', 'right'))).toEqual({ A: [4, 0, 4, 10], B: [0, 0, 4, 10] })
    expect(spots(nudgeTile(row, 'B', 'left'))).toEqual({ A: [4, 0, 4, 10], B: [0, 0, 4, 10] })
    expect(nudgeTile(row, 'A', 'left')).toBeNull()
  })
})

describe('resizing a tile', () => {
  it('moves what it now covers below it, as a drag does', () => {
    expect(spots(resizeTile(board, 'A', { w: 8 }))).toEqual({ A: [0, 0, 8, 10], B: [6, 10, 6, 10], C: [0, 20, 12, 8] })
  })

  it('keeps its left edge where the board has room, and moves it in where it has not', () => {
    expect(spots(resizeTile(board, 'B', { w: 12 }))).toEqual({
      A: [0, 10, 6, 10],
      B: [0, 0, 12, 10],
      C: [0, 20, 12, 8],
    })
  })

  it('stops at its least width and height, and at the board', () => {
    const tile = [{ ...at('A', 0, 0, 2, 9), minW: 2, minH: 9 }]
    expect(resizeTile(tile, 'A', { w: 1 })).toBeNull()
    expect(resizeTile(tile, 'A', { h: 8 })).toBeNull()
    expect(spots(resizeTile(tile, 'A', { w: 13 }))).toEqual({ A: [0, 0, 12, 9] })
  })
})

describe('placing a new tile', () => {
  const size = { w: 4, h: 10 }

  it('goes beside the tile it came from, to its right first', () => {
    const row = [at('A', 0, 0, 4, 10), at('C', 0, 10, 12, 8)]
    expect(placeNewTile(row, size, 'A')).toEqual({ x: 4, y: 0 })
    expect(placeNewTile([at('A', 8, 0, 4, 10)], size, 'A')).toEqual({ x: 4, y: 0 })
  })

  it("takes room in the last row when that tile's row is full, and none below every tile", () => {
    expect(placeNewTile(board, size, 'A')).toBeNull()
    expect(placeNewTile([...board, at('D', 0, 18, 4, 5)], size, 'A')).toEqual({ x: 4, y: 18 })
  })

  it('stays out of the row below when it is taller than the room beside the tile', () => {
    expect(placeNewTile([at('A', 0, 0, 6, 5), at('C', 0, 5, 12, 8)], { w: 6, h: 10 }, 'A')).toBeNull()
  })

  // The board packs upward, so it would be drawn beside A.
  it('takes no room the tile would rise out of', () => {
    expect(placeNewTile([at('A', 0, 0, 6, 18), at('B', 0, 18, 6, 18)], { w: 6, h: 18 }, 'B')).toBeNull()
  })
})

describe('adding a tile to a dashboard', () => {
  const tile = (id: string, x: number) => ({
    id,
    position: { x, y: 0, w: 36, h: 18 },
    content: { case: 'insight' as const, value: {} },
  })

  it('puts it below a full row, over no other tile', () => {
    const full = create(DashboardSchema, { id: 'd1', tiles: [tile('A', 0), tile('B', 36)] })
    const input = create(DashboardTileInputSchema, { position: { x: 0, y: 0, w: 36, h: 18 } })
    expect(addPlacedTile(full, input, 'A').tiles.at(-1)?.position).toMatchObject({ x: 0, y: 19 })
  })

  it('keeps the width it was placed at, which an old position would round to another', () => {
    const old = (id: string, x: number, w: number) => ({ ...tile(id, x), position: { x, y: 0, w, h: 18 } })
    const board = create(DashboardSchema, { id: 'd1', tiles: [old('A', 3, 15), old('B', 30, 42)] })
    const input = create(DashboardTileInputSchema, { position: { x: 3, y: 18, w: 15, h: 18 } })
    const position = addPlacedTile(board, input, 'A').tiles.at(-1)?.position
    expect(position && storedPositionToDisplay(position)).toMatchObject({ x: 3, y: 0, w: 2 })
  })
})
