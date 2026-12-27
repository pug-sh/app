import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  type Dashboard,
  DashboardSchema,
  type DashboardTile,
  DashboardTileInputSchema,
  DashboardTileViewMode,
  GridPositionSchema,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  countDashboardChanges,
  dashboardVersion,
  insertDraftTile,
  losesChange,
  patchTile,
  removeDraftTile,
  replacesCopy,
} from './draft-state'

const board = (...tiles: [id: string, x: number, y: number, h?: number][]) =>
  create(DashboardSchema, {
    id: 'd1',
    displayName: 'Board',
    tiles: tiles.map(([id, x, y, h = 18]) => ({ id, displayName: id, position: { x, y, w: 36, h } })),
  })

const note = create(DashboardTileInputSchema, { displayName: 'Note', position: { x: 0, y: 0, w: 72, h: 10 } })
const rowOf = (dashboard: ReturnType<typeof board>, id: string) =>
  dashboard.tiles.find(tile => tile.id === id)?.position?.y ?? 0

describe('insertDraftTile', () => {
  it("moves the tiles on and under the line down by the new tile's height, from the rows the board drew", () => {
    const before = board(['a', 0, 0], ['b', 0, 40], ['c', 36, 60])
    const drawn = new Map([
      ['a', 0],
      ['b', 18],
      ['c', 0],
    ])

    const after = insertDraftTile(before, note, 18, drawn)

    expect(after.tiles.at(-1)?.position?.y).toBe(18)
    expect(rowOf(after, 'a')).toBe(0)
    expect(rowOf(after, 'b')).toBe(28)
    expect(rowOf(after, 'c')).toBe(0)
  })

  it('keeps a stored row for a tile the board has not drawn', () => {
    const after = insertDraftTile(board(['a', 0, 0], ['b', 0, 18]), note, 18, new Map([['a', 0]]))
    expect(rowOf(after, 'b')).toBe(28)
  })
})

describe('countDashboardChanges', () => {
  it('counts an insert once, though every tile under it moved', () => {
    const before = board(['a', 0, 0], ['b', 0, 18], ['c', 0, 36])
    const after = insertDraftTile(
      before,
      note,
      18,
      new Map([
        ['a', 0],
        ['b', 18],
        ['c', 36],
      ]),
    )
    expect(countDashboardChanges(before, after)).toBe(1)
  })

  it('counts an insert once on a board with a stored gap, where the stored rows run in another order', () => {
    const before = board(['a', 0, 0], ['b', 0, 40], ['c', 36, 60])
    const drawn = new Map([
      ['a', 0],
      ['b', 18],
      ['c', 0],
    ])
    expect(countDashboardChanges(before, insertDraftTile(before, note, 18, drawn))).toBe(1)
  })

  it('counts a drag once, however many tiles it pushed aside', () => {
    expect(
      countDashboardChanges(
        board(['a', 0, 0], ['b', 0, 18], ['c', 0, 36]),
        board(['a', 0, 36], ['b', 0, 0], ['c', 0, 18]),
      ),
    ).toBe(1)
  })

  it('counts a delete once, and not the rows it closed up', () => {
    expect(
      countDashboardChanges(board(['a', 0, 0], ['b', 0, 18], ['c', 0, 36]), board(['a', 0, 0], ['c', 0, 18])),
    ).toBe(1)
  })
})

const unread = { case: 'unreadable' as const, value: {} }
const readAt = (minute: number, ...unreadable: string[]) =>
  create(DashboardSchema, {
    id: 'd1',
    updateTime: { seconds: BigInt(minute * 60) },
    tiles: ['a', 'b', 'c'].map(id => ({
      id,
      content: unreadable.includes(id) ? unread : { case: 'markdown' as const, value: { body: id } },
    })),
  })

describe('replacesCopy', () => {
  it('takes a newer version, and never an older one', () => {
    expect(replacesCopy(readAt(2), readAt(1))).toBe(true)
    expect(replacesCopy(readAt(1), readAt(2, 'a'))).toBe(false)
  })

  it('takes the same version once the server can read other tiles', () => {
    expect(replacesCopy(readAt(1), readAt(1, 'a'))).toBe(true)
    expect(replacesCopy(readAt(1, 'a'), readAt(1))).toBe(true)
    expect(replacesCopy(readAt(1, 'b'), readAt(1, 'a'))).toBe(true)
  })

  it("doesn't take the same version with its tiles in another order", () => {
    const reordered = readAt(1, 'a', 'b')
    reordered.tiles.reverse()
    expect(replacesCopy(reordered, readAt(1, 'a', 'b'))).toBe(false)
  })
})

describe('losesChange', () => {
  const body = create(MarkdownTileContentSchema, { body: 'mine' })
  const loses = (change: (draft: Dashboard) => Dashboard, saved: Dashboard) =>
    losesChange({ draft: change(readAt(1)), viewSnapshot: readAt(1), startedAt: 1 }, saved)
  const patched = (id: string, patch: Partial<DashboardTile>) => (draft: Dashboard) => patchTile(draft, id, patch)

  it.each<[string, Partial<DashboardTile>]>([
    ['content', { content: { case: 'markdown', value: body } }],
    ['view', { viewMode: DashboardTileViewMode.TABLE }],
  ])('finds a changed %s of a tile that is saved as unreadable, in the same version and a newer one', (_, patch) => {
    expect(loses(patched('a', patch), readAt(1, 'a'))).toBe(true)
    expect(loses(patched('a', patch), readAt(2, 'a'))).toBe(true)
  })

  it('finds none in a tile that is only renamed, described and moved, or deleted', () => {
    const position = create(GridPositionSchema, { x: 0, y: 4, w: 12, h: 9 })
    const rest = { displayName: 'Orders', description: 'Paid', position }
    expect(loses(patched('a', rest), readAt(1, 'a'))).toBe(false)
    expect(loses(draft => removeDraftTile(draft, 'a'), readAt(1, 'a'))).toBe(false)
  })

  it('finds none in a tile the server can read', () => {
    expect(loses(patched('b', { viewMode: DashboardTileViewMode.TABLE }), readAt(1, 'a'))).toBe(false)
  })

  // One about to be read again.
  it('finds none against an older copy', () => {
    expect(loses(patched('a', { viewMode: DashboardTileViewMode.TABLE }), readAt(0, 'a'))).toBe(false)
  })
})

it('orders versions within a second, and across one', () => {
  const versions = [
    { seconds: 100n, nanos: 900_000_000 },
    { seconds: 101n, nanos: 100_000_000 },
    { seconds: 101n, nanos: 100_001_000 },
  ].map(updateTime => dashboardVersion(create(DashboardSchema, { updateTime })))
  expect(versions[0] < versions[1] && versions[1] < versions[2]).toBe(true)
})
