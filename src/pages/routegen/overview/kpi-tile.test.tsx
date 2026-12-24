import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  type QueryRequest,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import type { CompareTo } from '../dashboards/compare-query'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})

const { buildTrendsQuery } = await import('./analytics-queries')
const KpiTile = (await import('./kpi-tile')).default
const { OverviewSkeleton } = await import('./overview-skeleton')

const day = (d: number, year = 2026) => new Date(Date.UTC(year, 6, d))

const totalOf = (value: number) => ({
  result: {
    case: 'trends',
    value: {
      series: [
        create(TrendSeriesSchema, {
          eventKind: 'page_view',
          points: [create(DataPointSchema, { time: timestampFromDate(day(8)), value })],
        }),
      ],
    },
  },
})
const trends = totalOf(5)
// What the server answers for a window that holds no events.
const nothing = { result: { case: 'trends', value: { series: [] } } }

const startOf = (req: QueryRequest) => (req.timeRange?.from ? timestampDate(req.timeRange.from).getTime() : undefined)

const starts = () =>
  query.mock.calls.map(([req]) => {
    const from = (req as QueryRequest).timeRange?.from
    return from ? timestampDate(from) : undefined
  })

const kpi = (compareTo: CompareTo, range = { from: day(8), to: day(11) }) => (
  <KpiTile
    title="Event volume"
    via="page_view"
    query={buildTrendsQuery('page_view', AggregationType.TOTAL)}
    range={range}
    granularity={Granularity.DAY}
    queryKeyPrefix="test-kpi"
    compareTo={compareTo}
  />
)

describe('the Overview KPI tile', () => {
  // A heading to a screen reader and a label to the eye, so a theme's title font is for the figure under it.
  it('keeps its name in the text font', async () => {
    query.mockResolvedValue(trends)
    render(kpi('off'))
    const name = screen.getByRole('heading', { name: 'Event volume' })
    expect([...name.classList]).toEqual(expect.arrayContaining(['font-sans', 'font-normal']))
    await screen.findByText('page_view')
  })

  it('keeps it there while it loads', () => {
    render(<OverviewSkeleton mode="product" stat="users" granularity={Granularity.DAY} />)
    const name = screen.getByRole('heading', { name: 'Event volume' })
    expect([...name.classList]).toEqual(expect.arrayContaining(['font-sans', 'font-normal']))
  })

  it('compares against the window the page picked', async () => {
    query.mockResolvedValue(trends)
    render(kpi('1y'))
    expect(await screen.findByText('vs 1 year ago · page_view')).toBeTruthy()
    expect(starts()).toContainEqual(day(8, 2025))
  })

  it.each([
    ['1y', 'no data 1 year ago · page_view'],
    ['prior', 'no prior data · page_view'],
  ] as const)('says so when the %s window held no data, in place of its name', async (compareTo, text) => {
    query.mockImplementation(async (req: QueryRequest) => (startOf(req) === day(8).getTime() ? trends : nothing))
    render(kpi(compareTo))
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.queryByText(/^vs /)).toBeNull()
  })

  // A sum of real amounts can come to 0. That window held data, so it keeps its name.
  it('keeps naming a window whose own figure is 0', async () => {
    query.mockImplementation(async (req: QueryRequest) => (startOf(req) === day(8).getTime() ? trends : totalOf(0)))
    render(kpi('1y'))
    // The row holds its space under the same words, unseen, until the window answers.
    await waitFor(() => expect(screen.getByText('vs 1 year ago · page_view').closest('.invisible')).toBeNull())
  })

  it('names no comparison and asks for one window when compare is off', async () => {
    query.mockResolvedValue(trends)
    render(kpi('off'))
    expect(await screen.findByText('page_view')).toBeTruthy()
    // Requests go out on a timer, so a comparison that shouldn't exist may not have been sent yet.
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(query).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/^vs /)).toBeNull()
  })

  // The hook keeps a window's answer when the window changes, so the old delta would sit under the new name.
  it('shows no delta under a new window until that window lands', async () => {
    let release: (value: unknown) => void = () => {}
    const fourWeeksBack = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) => {
      if (startOf(req) === Date.UTC(2026, 5, 10)) return fourWeeksBack
      return startOf(req) === day(1).getTime() ? totalOf(5) : totalOf(10)
    })
    const { rerender } = render(kpi('1w'))
    expect(await screen.findByText('100.0%')).toBeTruthy()

    rerender(kpi('4w'))
    expect(screen.queryByText('100.0%')).toBeNull()

    await act(async () => release(totalOf(8)))
    expect(await screen.findByText('25.0%')).toBeTruthy()
  })

  // A new range asks for both windows again, and the earlier one can land first, beside the total the hook
  // kept from the old range.
  it('shows no delta for a new range until its own total lands', async () => {
    let release: (value: unknown) => void = () => {}
    const newTotal = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) => {
      if (startOf(req) === day(22).getTime()) return newTotal
      if (startOf(req) === day(15).getTime()) return totalOf(4)
      return startOf(req) === day(1).getTime() ? totalOf(5) : totalOf(10)
    })
    const { rerender } = render(kpi('1w'))
    expect(await screen.findByText('100.0%')).toBeTruthy()

    rerender(kpi('1w', { from: day(22), to: day(25) }))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(starts()).toContainEqual(day(15))
    expect(screen.queryByText('150.0%')).toBeNull()

    await act(async () => release(totalOf(20)))
    expect(await screen.findByText('400.0%')).toBeTruthy()
  })

  it('links to the dates its number covers', async () => {
    query.mockResolvedValue(trends)
    // The page sends no granularity until it has dates or a pick of one, and the tile asks by its own.
    render(<KpiTile {...kpi('off').props} granularity={undefined} />)
    await screen.findByText('page_view')

    fireEvent.click(screen.getByRole('button', { name: 'Tile menu: Event volume' }))
    const items = (await screen.findAllByRole('menuitem')) as HTMLAnchorElement[]
    const opens = items.map(({ href }) => readFilterQueryParams(new URL(href).search))
    expect(opens.map(({ timeRange }) => timeRange)).toEqual(Array(3).fill({ from: day(8), to: day(11) }))
    const [asked] = query.mock.calls[0] as [QueryRequest]
    expect(opens[0].granularity).toBe(asked.granularity)
  })
})
