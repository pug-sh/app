import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { type QueryRequest, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { showEverything } from '@/test/on-screen'

const { getFilterSchema, query } = vi.hoisted(() => ({ getFilterSchema: vi.fn(), query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({ getFilterSchema, query }),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
  }
})

const DRAGGED = { from: new Date('2026-05-02T00:00:00Z'), to: new Date('2026-05-04T23:59:59.999Z') }
// A tile's chart stands in as the way to zoom in that it is handed: offering it after a drag is the chart's, tested
// there.
vi.mock('../dashboards/insight-tile-view', async () => {
  const { use } = await import('react')
  const { ChartAnnotationsContext } = await import('@/pages/routegen/insights/charts/annotations-context')
  return {
    InsightTileView: () => {
      const zoom = use(ChartAnnotationsContext)?.zoom
      return zoom ? (
        <button type="button" onClick={() => zoom(DRAGGED)}>
          Zoom in
        </button>
      ) : null
    },
  }
})

const Overview = (await import('./index.page')).default

const open = async () => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
  render(
    <Provider store={store}>
      <Overview />
    </Provider>,
  )
  await waitFor(() => expect(query).toHaveBeenCalled())
}
const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByText(chip))
  fireEvent.click(screen.getByText(option))
}
const zooms = () => screen.queryAllByRole('button', { name: 'Zoom in' })
const params = () => Object.fromEntries(new URLSearchParams(window.location.search))

beforeEach(() => {
  getFilterSchema.mockResolvedValue(
    create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 1n }] }),
  )
  query.mockReset().mockResolvedValue(create(QueryResponseSchema))
  window.history.replaceState(null, '', '/')
})

it("a zoom in to one of the Overview's charts is the page's range from then on", async () => {
  await open()
  query.mockClear()
  fireEvent.click(zooms()[0])

  await waitFor(() => expect(query).toHaveBeenCalled())
  const { timeRange } = query.mock.calls[0][0] as QueryRequest
  expect(timeRange?.from && timestampDate(timeRange.from)).toEqual(DRAGGED.from)
  expect(timeRange?.to && timestampDate(timeRange.to)).toEqual(DRAGGED.to)
  // A range somebody picked is in the link, unlike the one the page opens with.
  expect(params()).toMatchObject({ tf: `${DRAGGED.from.getTime()}`, tt: `${DRAGGED.to.getTime()}` })
})

// Under "Default range" each of its tiles has a range of its own, and no one of those is the page's to change.
it('product analytics offers one only while the page has a range', async () => {
  showEverything()
  await open()
  pick('view', 'Product analytics')
  await waitFor(() => expect(zooms()).not.toHaveLength(0))
  pick('time', 'Default range')
  expect(zooms()).toHaveLength(0)
})

// Every one of its panels draws the last 24 hours then.
it('traffic analytics offers one without a range too', async () => {
  await open()
  pick('time', 'Default range')
  expect(zooms()).not.toHaveLength(0)
})
