import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, useLayoutEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  DataPointSchema,
  Granularity,
  InsightType,
  type QueryRequest,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { CompareTo } from '../dashboards/compare-query'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

// The RPC atom builds a real ConnectRPC client at read time. The tile fires two queries (the live
// window and the prior one), and the caption only appears once the second lands.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { buildTrafficStatQuery } = await import('./traffic-queries')
const { TrafficChartTile } = await import('./traffic-chart-tile')

const at = (hour: number) => new Date(Date.UTC(2026, 6, 20, hour))

const trends = (values: number[]) => ({
  result: {
    case: 'trends',
    value: {
      series: [
        create(TrendSeriesSchema, {
          eventKind: 'page_view',
          points: values.map((value, i) => create(DataPointSchema, { time: timestampFromDate(at(i)), value })),
        }),
      ],
    },
  },
})

const tile = (compareTo: CompareTo = 'prior', granularity = Granularity.HOUR) => (
  <TrafficChartTile
    statLabel="Visitors"
    navName="page_view"
    query={buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS)}
    range={{ from: at(0), to: at(3) }}
    granularity={granularity}
    queryKeyPrefix="test"
    compareTo={compareTo}
  />
)

const starts = () =>
  query.mock.calls.map(([req]) => {
    const from = (req as QueryRequest).timeRange?.from
    return from ? timestampDate(from) : undefined
  })

const startOf = (req: QueryRequest) => (req.timeRange?.from ? timestampDate(req.timeRange.from).getTime() : undefined)
const footer = () => document.querySelector('p.text-faint')?.textContent

// The bug this tile exists to fix: the caption and the "via <event>" footer were two separate faint lines
// stacked on each other. Only one <p> may carry both, and only while a dashed line is drawn.
describe('TrafficChartTile footer', () => {
  it('names the dashed line on the tile footer once the prior window lands', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))

    const { container } = render(tile())
    expect(screen.getByText('via page_view')).toBeTruthy()

    await waitFor(() => expect(screen.getByText('via page_view · dashed line is the previous period')).toBeTruthy())
    expect(container.querySelectorAll('p.text-faint')).toHaveLength(1)
  })

  it('leaves the footer alone when the prior window has nothing to draw', async () => {
    query.mockResolvedValue(trends([0, 0, 0, 0]))

    render(tile())

    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(screen.getByText('via page_view')).toBeTruthy()
  })

  it('names the offset on the footer, and queries that window', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('1w'))
    await waitFor(() => expect(screen.getByText('via page_view · dashed line is 1 week earlier')).toBeTruthy())
    expect(starts()).toContainEqual(new Date(Date.UTC(2026, 6, 13)))
  })

  it('draws no dashed line and sends one query when compare is off', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('off'))
    await waitFor(() => expect(query).toHaveBeenCalled())
    // Requests go out on a timer, so a comparison that shouldn't exist may not have been sent yet.
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(query).toHaveBeenCalledTimes(1)
    expect(screen.getByText('via page_view')).toBeTruthy()
  })

  // The chart reports that its dashed line went in an effect, a commit later, and RTL runs effects
  // before rerender returns. So the probe reads the footer in the commit that switched.
  it.each(['off', '1w'] as const)('drops the caption in the same render when compare turns to %s', async next => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    const footers: (string | null | undefined)[] = []
    const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
      useLayoutEffect(() => {
        footers.push(document.querySelector('p.text-faint')?.textContent)
      }, [compareTo])
      return null
    }
    const view = (compareTo: CompareTo) => (
      <>
        {tile(compareTo)}
        <Probe compareTo={compareTo} />
      </>
    )
    const { rerender } = render(view('4w'))
    await waitFor(() => expect(screen.getByText('via page_view · dashed line is 4 weeks earlier')).toBeTruthy())

    rerender(view(next))
    expect(footers.at(-1)).toBe('via page_view')
  })

  // The hook keeps a window's answer when the window changes, so the old line would sit under the new name.
  it('draws no dashed line under a new window until that window lands', async () => {
    let release: (value: unknown) => void = () => {}
    const fourWeeksBack = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) =>
      startOf(req) === Date.UTC(2026, 5, 22) ? fourWeeksBack : trends([4, 9, 6, 7]),
    )
    const { rerender } = render(tile('1w'))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 1 week earlier'))

    rerender(tile('4w'))
    expect(footer()).toBe('via page_view')

    await act(async () => release(trends([2, 3, 2, 3])))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 4 weeks earlier'))
  })

  // Points pair up by position, so on monthly buckets either would draw the month before.
  it.each(['1w', '4w'] as const)('draws no dashed line for %s on monthly buckets', async offset => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile(offset, Granularity.MONTH))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(footer()).toBe('via page_view')
  })

  it('still draws an offset as long as a bucket', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('1m', Granularity.MONTH))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 1 month earlier'))
  })

  // Jul 19 2026 is a Sunday; a month back is a Friday and a year back a Saturday.
  it.each([
    ['1m', '4 weeks', Date.UTC(2026, 5, 21)],
    ['1y', '52 weeks', Date.UTC(2025, 6, 20)],
  ] as const)('goes back whole weeks for %s on weekly buckets', async (offset, text, sunday) => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile(offset, Granularity.WEEK))
    await waitFor(() => expect(starts()).toContainEqual(new Date(sunday)))
    await waitFor(() => expect(footer()).toBe(`via page_view · dashed line is ${text} earlier`))
  })
})
