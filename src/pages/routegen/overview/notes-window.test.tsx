import { timestampDate } from '@bufbuild/protobuf/wkt'
import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))

// The modules below import the RPC atoms, and the real ones pull in network/transport, which throws at
// module scope when VITE_API_BASE_URL is unset. Only the notes are read here.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({}),
    annotationsRPCAtom: atom({ list }),
  }
})

// The page gates on an active project before it renders anything, and nothing bootstraps one here.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1', name: 'Test' }) }
})

// One event is all `hasEvents` needs to render the analytics body rather than SetupMode.
vi.mock('./overview.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('./overview.atoms')>()
  const { atom } = await import('jotai')
  const { create } = await import('@bufbuild/protobuf')
  const { GetFilterSchemaResponseSchema } = await import('@/api/genproto/common/v1/filter_schema_pb')
  return {
    ...actual,
    overviewSchemaAtom: atom(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(1) }] }),
    ),
    fetchOverviewSchemaAtom: atom(null, () => {}),
  }
})

// Both modes stand in for their charts: the window the notes are read over is the whole assertion.
vi.mock('./traffic-analytics-mode', () => ({ default: () => <div /> }))
vi.mock('./analytics-mode', () => ({ default: () => <div /> }))

const Overview = (await import('./index.page')).default

const setSearch = (search: string) => window.history.replaceState(null, '', `/${search}`)
const listedFrom = () => timestampDate(list.mock.calls[0][0].startTime)

// The charts start at the window's start floored to a whole bucket, so a note saved to the first bucket
// sits before the window: the notes have to be read from the same floor, at the granularity the charts
// draw, or that note never comes back.
describe("the Overview's notes", () => {
  beforeEach(() => {
    list.mockResolvedValue({ annotations: [], nextPageToken: '' })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-08T10:30:20Z'))
    setSearch('')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.resetAllMocks()
  })

  // The traffic panels resolve "Auto" against the last 24 hours, to hourly buckets.
  it('start on the first hour the default window draws', async () => {
    render(<Overview />)

    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(listedFrom()).toEqual(new Date('2026-07-07T10:00:00Z'))
  })

  it('start on the first week a picked weekly window draws', async () => {
    setSearch(`?tf=${Date.UTC(2026, 6, 1, 12)}&tt=${Date.UTC(2026, 6, 8, 12)}&gr=4`)
    render(<Overview />)

    await waitFor(() => expect(list).toHaveBeenCalled())
    // July 1 is a Wednesday; its week starts on Sunday, June 28.
    expect(listedFrom()).toEqual(new Date('2026-06-28T00:00:00Z'))
  })
})
