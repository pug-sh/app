import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, expect, it, vi } from 'vitest'
import { DashboardTileSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { keepFading } from '@/test/note-charts'

// What a tile's chart draws is tested with the chart.
vi.mock('./insight-tile-content', () => ({ DashboardInsightContent: () => null }))

const { DashboardTileBody } = await import('./tiles')

afterEach(() => {
  vi.restoreAllMocks()
})

const trend = (viewMode: DashboardTileViewMode) =>
  create(DashboardTileSchema, {
    id: 't1',
    displayName: 'Visitors',
    viewMode,
    content: { case: 'insight', value: { spec: { insightType: InsightType.TRENDS } } },
  })

const openMenu = async (viewMode: DashboardTileViewMode, onMouseDown?: () => void) => {
  const store = createStore()
  render(
    <Provider store={store}>
      <div onMouseDown={onMouseDown}>
        <DashboardTileBody tile={trend(viewMode)} editing onPatch={() => {}} onDuplicate={() => {}} />
      </div>
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  return store
}
const items = () => screen.getAllByRole('menuitem').map(item => item.textContent)

// The one setting for every chart, which the page's toolbar has too.
it("a tile's menu hides the notes, and shows them again", async () => {
  const store = await openMenu(DashboardTileViewMode.LINE)
  expect(items()).toEqual(['Duplicate', 'Hide notes'])

  fireEvent.click(screen.getByRole('menuitem', { name: 'Hide notes' }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(store.get(activeNotesPrefsAtom).on).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Show notes' }))
  expect(store.get(activeNotesPrefsAtom).on).toBe(true)
})

it("a tile's menu goes on saying what it did while it fades out", async () => {
  await openMenu(DashboardTileViewMode.LINE)
  keepFading()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Hide notes' }))
  await waitFor(() => expect(screen.getByRole('menu').dataset).toHaveProperty('closed'))
  expect(items()).toEqual(['Duplicate', 'Hide notes'])
})

// The grid around a tile selects it on a press, and the menu is inside the tile for React, though not on the page.
it("a press in a tile's menu leaves the tile alone", async () => {
  const pressed = vi.fn()
  await openMenu(DashboardTileViewMode.LINE, pressed)
  for (const item of screen.getAllByRole('menuitem')) fireEvent.mouseDown(item)
  expect(pressed).not.toHaveBeenCalled()
})

it('the menu of a tile that draws no notes has nothing for them', async () => {
  await openMenu(DashboardTileViewMode.KPI)
  expect(items()).toEqual(['Duplicate'])
})
