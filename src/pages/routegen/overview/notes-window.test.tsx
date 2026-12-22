import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { AnnotationSchema, ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { showEverything } from '@/test/on-screen'
import { inZoneAsync } from '@/test/timezone'

const { getFilterSchema, list, query } = vi.hoisted(() => ({
  getFilterSchema: vi.fn(),
  list: vi.fn(),
  query: vi.fn(),
}))

// The modules below import the RPC atoms, and the real ones pull in network/transport, which throws at
// module scope when VITE_API_BASE_URL is unset. The tiles query for their charts; each chart reads its
// notes.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({ getFilterSchema, query }),
    annotationsRPCAtom: atom({ list }),
  }
})

const Overview = (await import('./index.page')).default

const setSearch = (search: string) => window.history.replaceState(null, '', `/${search}`)
const listedFrom = (call = 0) => timestampDate(list.mock.calls[call][0].startTime)
// A fresh store per test: the view mode lives in an atom, and the default store would carry it into the next.
const open = () => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
  render(
    <Provider store={store}>
      <Overview />
    </Provider>,
  )
}
const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByText(chip))
  fireEvent.click(screen.getByText(option))
}

// The charts start at the window's start floored to a whole bucket, so a note saved to the first bucket
// sits before the window: the notes have to be read from the same floor, at the granularity the charts
// draw, or that note never comes back.
describe("the Overview's notes", () => {
  beforeEach(() => {
    // One event is all the page needs to draw its tiles rather than the setup screen.
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(1) }] }),
    )
    list.mockResolvedValue({ annotations: [], nextPageToken: '' })
    query.mockResolvedValue(create(QueryResponseSchema))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-08T10:30:20Z'))
    setSearch('')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it('have one control, in both modes', async () => {
    open()
    expect(await screen.findByText('notes')).toBeTruthy()
    pick('view', 'Product analytics')
    expect(screen.getByText('notes')).toBeTruthy()
  })

  it('print in a list under its charts', async () => {
    const at = timestampFromDate(new Date('2026-07-08T09:00:00Z'))
    const annotations = [create(AnnotationSchema, { id: 'n1', text: 'Launch', startTime: at })]
    list.mockResolvedValue(create(ListResponseSchema, { annotations }))
    const series = [{ eventKind: 'page_view', points: [{ time: at, value: 5 }] }]
    query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
    open()
    const heading = await screen.findByRole('heading', { name: 'Notes' }, { timeout: 5000 })
    expect(heading.parentElement?.textContent).toContain('Launch')
  })

  // The traffic panels resolve "Auto" against the last 24 hours, to hourly buckets.
  it('start on the first hour the default window draws', async () => {
    open()

    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(listedFrom()).toEqual(new Date('2026-07-07T10:00:00Z'))
  })

  it('start on the first week a picked weekly window draws', async () => {
    setSearch(`?tf=${Date.UTC(2026, 6, 1, 12)}&tt=${Date.UTC(2026, 6, 8, 12)}&gr=4`)
    open()

    await waitFor(() => expect(list).toHaveBeenCalled())
    // July 1 is a Wednesday; its week starts on Sunday, June 28.
    expect(listedFrom()).toEqual(new Date('2026-06-28T00:00:00Z'))
  })

  // With "Default range" picked, product tiles keep windows of their own: 90 days for the trends, 30 for the
  // breakdowns. No one window over the page would match both.
  it("start on the first day each product tile's own window draws", () =>
    inZoneAsync('UTC', async () => {
      showEverything()
      open()
      await waitFor(() => expect(list).toHaveBeenCalled())
      pick('view', 'Product analytics')
      list.mockClear()
      pick('time', 'Default range')

      await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
      const days = [listedFrom(0), listedFrom(1)].map(day => day.toISOString()).sort()
      expect(days).toEqual(['2026-04-09T00:00:00.000Z', '2026-06-08T00:00:00.000Z'])
    }))
})
