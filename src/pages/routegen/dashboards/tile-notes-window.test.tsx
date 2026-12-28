import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, render, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { showEverything } from '@/test/on-screen'

const { query, list } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => null }))
vi.mock('./insight-tile-view', () => ({ InsightTileView: () => null }))

const { DashboardGrid } = await import('./grid')

const tile = create(DashboardTileSchema, {
  id: 't1',
  content: {
    case: 'insight',
    value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'visit' } }] } },
  },
})
const october = { from: new Date('2026-10-01T00:00:00Z'), to: new Date('2026-10-08T00:00:00Z') }
const november = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-08T00:00:00Z') }

const view = (range: typeof october) => (
  <Provider>
    <DashboardGrid tiles={[tile]} globalTimeRange={range} globalGranularity={Granularity.DAY} globalFilters={[]} />
  </Provider>
)

const listedFrom = () => list.mock.calls.map(([req]) => timestampDate(req.startTime).toISOString())

beforeEach(() => {
  showEverything()
  vi.resetAllMocks()
  list.mockResolvedValue(create(ListResponseSchema))
})

// While another range's result loads the tile keeps drawing the last one, so its notes stay on that window too: notes
// read over the new range would sit on buckets the chart doesn't draw yet.
it("reads a tile's notes over the window its chart draws, not one still loading", async () => {
  query.mockResolvedValueOnce(create(QueryResponseSchema)).mockReturnValue(new Promise(() => {}))
  const { rerender } = render(view(october))
  await waitFor(() => expect(listedFrom()).toEqual([october.from.toISOString()]))

  rerender(view(november))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  await act(async () => {})

  expect(listedFrom()).toEqual([october.from.toISOString()])
})
