import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, expect, it, vi } from 'vitest'
import { DashboardTileSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { keepFading } from '@/test/note-charts'
import type { AnswerAge } from './stored-answers'

// What a tile's chart draws is tested with the chart; this one only reports the age its test sets.
const { answer } = vi.hoisted(() => ({
  answer: { age: undefined as AnswerAge | undefined, refreshes: undefined as number | undefined },
}))
vi.mock('./insight-tile-content', async () => {
  const { useEffect } = await import('react')
  return {
    DashboardInsightContent: ({
      onAnswerAge,
      refreshes,
    }: {
      onAnswerAge?: (age: AnswerAge) => void
      refreshes?: number
    }) => {
      answer.refreshes = refreshes
      useEffect(() => {
        if (answer.age) onAnswerAge?.(answer.age)
      }, [onAnswerAge])
      return null
    },
  }
})

const { DashboardTileBody } = await import('./tiles')

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  answer.age = undefined
  answer.refreshes = undefined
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

it("shows an answer's age once it turns old while the board is being edited", () => {
  vi.useFakeTimers()
  answer.age = { computedAt: new Date(Date.now() - 60_000), oldAt: new Date(Date.now() + 60_000) }
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={trend(DashboardTileViewMode.LINE)}
        editing
        onPatch={() => {}}
        storedAnswers={{ refreshes: 0, report: vi.fn() }}
      />
    </Provider>,
  )
  const shown = () => {
    const age = screen.queryByText(/^Updated/)?.closest('.truncate')
    return !!age && !age.classList.contains('hidden')
  }
  expect(shown()).toBe(false)

  act(() => vi.advanceTimersByTime(90_000))
  expect(shown()).toBe(true)
})

const signups = (viewMode: DashboardTileViewMode) =>
  create(DashboardTileSchema, {
    id: 't1',
    displayName: 'Visitors',
    viewMode,
    content: {
      case: 'insight',
      value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }] } },
    },
  })

it('an edited tile has every action of its own in its menu, Delete last', async () => {
  const onRemove = vi.fn()
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        editing
        onPatch={() => {}}
        onDuplicate={() => {}}
        onRemove={onRemove}
      />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual(['Duplicate', 'Open in Insights', 'Hide notes', 'Delete'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
  expect(onRemove).toHaveBeenCalledWith('t1')
})

it("a viewed tile's menu opens it in Insights, runs it again, and edits it", async () => {
  const onEdit = vi.fn()
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        onEdit={onEdit}
        storedAnswers={{ refreshes: 2, report: vi.fn() }}
      />
    </Provider>,
  )
  expect(screen.getByRole('button', { name: 'Share chart' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual(['Open in Insights', 'Refresh this tile', 'Edit tile', 'Hide notes'])
  const link = screen.getByRole('menuitem', { name: 'Open in Insights' })
  expect(link.getAttribute('href')).toMatch(/^\/insights\?.*signup/)

  expect(answer.refreshes).toBe(2)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Refresh this tile' }))
  expect(answer.refreshes).toBe(3)

  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit tile' }))
  expect(onEdit).toHaveBeenCalledWith('t1')
})

it("a viewer's menu has no Edit tile, and a chart Insights can't draw has no link", async () => {
  render(
    <Provider store={createStore()}>
      <DashboardTileBody tile={trend(DashboardTileViewMode.LINE)} storedAnswers={{ refreshes: 0, report: vi.fn() }} />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual(['Refresh this tile', 'Hide notes'])
})
