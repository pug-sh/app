import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  DashboardSchema,
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  UnreadableTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { AggregationType, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'

const { rpc, org } = vi.hoisted(() => ({ rpc: { list: vi.fn(), addTiles: vi.fn() }, org: { role: 0 } }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom(() => ({ id: 'o1', ...org })),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
vi.mock('./insight-tile-content', () => ({ DashboardInsightContent: () => null }))
const { DashboardTileBody } = await import('./tiles')

const tile = (aggregation = AggregationType.TOTAL, events = 1) =>
  create(DashboardTileSchema, {
    id: 'draft-1',
    dashboardId: 'd1',
    displayName: 'Visitors',
    viewMode: DashboardTileViewMode.LINE,
    position: { x: 12, y: 40, w: 24, h: 20 },
    content: {
      case: 'insight',
      value: {
        spec: {
          insightType: InsightType.TRENDS,
          events: Array.from({ length: events }, () => ({ event: { kind: 'page_view' }, aggregation })),
        },
      },
    },
  })

const openMenu = async ({ role = OrgRole.MEMBER, editing = true, shown = tile() } = {}) => {
  org.role = role
  const store = createStore()
  const drawn = (tile: DashboardTile) => (
    <Provider store={store}>
      <DashboardTileBody
        tile={tile}
        editing={editing}
        onPatch={() => {}}
        onDuplicate={() => {}}
        onRemove={() => {}}
        onEdit={() => {}}
      />
    </Provider>
  )
  const { rerender } = render(drawn(shown))
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  return (tile: DashboardTile) => rerender(drawn(tile))
}
const copyItem = () => screen.queryByRole('menuitem', { name: 'Copy to dashboard' })
const openList = async () => {
  const redraw = await openMenu()
  await act(async () => fireEvent.click(copyItem() as HTMLElement))
  return redraw
}

beforeEach(() => {
  rpc.list.mockReset().mockResolvedValue({
    dashboards: [
      create(DashboardSchema, { id: 'd1', displayName: 'Here' }),
      create(DashboardSchema, { id: 'd2', displayName: 'Growth' }),
    ],
  })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
})

it('swaps the menu for the other dashboards, and copies the tile as it is on screen', async () => {
  await openList()
  const popup = screen.getByRole('dialog', { name: 'Copy to dashboard' })
  expect(popup.hasAttribute('data-pug-no-capture')).toBe(true)
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(screen.queryByRole('option', { name: 'Here' })).toBeNull()

  await act(async () => fireEvent.click(screen.getByRole('option', { name: 'Growth' })))
  expect(rpc.addTiles.mock.calls[0]?.[0]).toMatchObject({
    dashboardId: 'd2',
    tiles: [{ id: '', displayName: 'Visitors', viewMode: DashboardTileViewMode.LINE, position: { w: 24, h: 20 } }],
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

// The list opens under the pointer, so a double-click's second click lands on its first dashboard.
it('adds nothing on the second click of a double-click', async () => {
  await openList()
  const first = screen.getByRole('option', { name: 'Growth' })
  await act(async () => fireEvent.click(first, { detail: 2 }))
  expect(rpc.addTiles).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(first, { detail: 1 }))
  expect(rpc.addTiles).toHaveBeenCalledTimes(1)
})

// The menu around the search takes every letter to find an item by, and the arrows and Home to move between them.
it('leaves the keys to the search, all but Escape', async () => {
  await openList()
  const search = screen.getByRole('combobox')
  expect(document.activeElement).toBe(search)
  for (const key of ['g', ' ', 'ArrowLeft']) expect(fireEvent.keyDown(search, { key })).toBe(true)
  fireEvent.keyDown(search, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('opens on its items again after a copy was given up', async () => {
  await openList()
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(copyItem()).toBeTruthy()
})

// A read that lands meanwhile, from a server that doesn't know the chart.
it('gives way to the menu once the tile can no longer be copied', async () => {
  const redraw = await openList()
  const unreadable = tile()
  unreadable.content = { case: 'unreadable', value: create(UnreadableTileContentSchema) }
  redraw(unreadable)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Delete'])
})

it('says what a tile the server would refuse needs, and lists nothing', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue(1)
  await openMenu({ shown: tile(AggregationType.SUM) })
  fireEvent.click(copyItem() as HTMLElement)
  expect(error).toHaveBeenCalledWith('Select a property for the aggregation in Visitors')
  expect(rpc.list).not.toHaveBeenCalled()
})

it('says which limit a tile is over, and lists nothing', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue(1)
  await openMenu({ shown: tile(AggregationType.TOTAL, 51) })
  fireEvent.click(copyItem() as HTMLElement)
  expect(error).toHaveBeenCalledWith('Fix the query in Visitors. A chart can have at most 50 events.')
  expect(rpc.list).not.toHaveBeenCalled()
})

it('is there only while editing, for someone who can save', async () => {
  await openMenu({ editing: false })
  expect(copyItem()).toBeNull()
})

it('is not there for the demo, whose edits are never saved', async () => {
  await openMenu({ role: OrgRole.VIEWER })
  expect(copyItem()).toBeNull()
})
