import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DashboardSchema,
  type DashboardsServiceUpsertRequest,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { pendingEditDashboardIdAtom } from '../dashboard.atoms'
import { buildInsightSpec, getInsightEditorDefaults } from '../query'

const { upsert } = vi.hoisted(() => ({ upsert: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { create } = await import('@bufbuild/protobuf')
  const { GetFilterSchemaResponseSchema } = await import('@/api/genproto/common/v1/filter_schema_pb')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom({ upsert }),
    insightsRPCAtom: atom({ getFilterSchema: async () => create(GetFilterSchemaResponseSchema) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  const { OrgRole } = await import('@/api/genproto/dashboard/orgs/v1/orgs_pb')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
vi.mock('../grid', () => ({
  DashboardGrid: ({
    tiles,
    onSelectTile,
    settingsTileId,
    renderSettings,
  }: {
    tiles: { id: string; displayName: string }[]
    onSelectTile?: (id: string) => void
    settingsTileId?: string | null
    renderSettings?: (anchor: number) => ReactNode
  }) => (
    <>
      {tiles.map(tile => (
        <button key={tile.id} type="button" onClick={() => onSelectTile?.(tile.id)}>
          Open {tile.displayName}
        </button>
      ))}
      {settingsTileId ? renderSettings?.(50) : null}
    </>
  ),
}))

const { useDashboardEditor } = await import('./use-dashboard-editor')
const { DashboardCanvas } = await import('./dashboard-canvas')

// What the data tab writes into the draft for a trends row: buildInsightSpec over its editor state.
const trendSpec = (kind: string, aggregation: AggregationType, aggregationProperty?: string) =>
  buildInsightSpec({
    ...getInsightEditorDefaults(),
    insightType: InsightType.TRENDS,
    validEntries: [createEntry(kind, { aggregation, aggregationProperty })],
  })

const insightTile = (id: string, displayName: string, spec: InsightQuerySpec) => ({
  id,
  displayName,
  content: { case: 'insight' as const, value: { spec } },
})

const dashboard = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Revenue',
  tiles: [
    insightTile('t1', 'Signups', trendSpec('signup', AggregationType.TOTAL)),
    insightTile('t2', 'Purchases', trendSpec('purchase', AggregationType.TOTAL)),
  ],
})

const renderEditor = () => {
  const store = createStore()
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
  return renderHook(() => useDashboardEditor({ dashboardId: dashboard.id, dashboard, setDashboard: vi.fn() }), {
    wrapper,
  })
}

const Editor = () => (
  <DashboardCanvas
    editor={useDashboardEditor({ dashboardId: dashboard.id, dashboard, setDashboard: vi.fn() })}
    globalTimeRange={undefined}
    tileGranularityOverride={undefined}
    globalFilters={[]}
    storedAnswers={{ refreshes: 0, report: vi.fn() }}
    deleteTarget={null}
    deleting={false}
    onCancelDelete={vi.fn()}
    onConfirmDelete={vi.fn()}
  />
)

// Edit the Purchases tile's measure the way its data tab does, then leave it for the other tile.
const editPurchases = (result: ReturnType<typeof renderEditor>['result'], spec: InsightQuerySpec) => {
  act(() => result.current.enterEditMode())
  act(() => result.current.selectTile('t2'))
  act(() =>
    result.current.patchSelectedTileSilent({
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec }) },
    }),
  )
  act(() => result.current.selectTile('t1'))
}

beforeEach(() => {
  localStorage.clear()
  upsert.mockReset().mockResolvedValue({ dashboard })
})

describe('saving a dashboard', () => {
  it('sends nothing while a Sum has no property, and points at the tile that needs one', async () => {
    const error = vi.spyOn(toast, 'error')
    const { result } = renderEditor()
    editPurchases(result, trendSpec('purchase', AggregationType.SUM))

    await act(() => result.current.handleSave())

    expect(upsert).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Purchases'))
    // Its settings open, with the property picker the toast asks for.
    expect(result.current.selectedTileId).toBe('t2')
    expect(result.current.mode).toBe('edit')
  })

  it('opens the property picker again after its settings were closed', async () => {
    const store = createStore()
    store.set(pendingEditDashboardIdAtom, dashboard.id)
    render(
      <Provider store={store}>
        <Editor />
      </Provider>,
    )
    fireEvent.click(screen.getByText('Open Signups'))
    fireEvent.click(screen.getByText('Total events'))
    fireEvent.click(await screen.findByRole('button', { name: 'Sum' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))
    expect(screen.queryByText('Select numeric property')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(upsert).not.toHaveBeenCalled()
    expect(screen.getByText('Select numeric property')).toBeTruthy()
  })

  it('sends the Sum once its property is chosen', async () => {
    const { result } = renderEditor()
    editPurchases(result, trendSpec('purchase', AggregationType.SUM, 'amount'))

    await act(() => result.current.handleSave())

    expect(upsert).toHaveBeenCalledTimes(1)
    const request = upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest
    const sent = request.tiles.find(tile => tile.id === 't2')?.content
    expect(sent?.case === 'insight' ? sent.value.spec?.events[0] : undefined).toMatchObject({
      aggregation: AggregationType.SUM,
      aggregationProperty: 'amount',
    })
    expect(result.current.mode).toBe('view')
  })
})
