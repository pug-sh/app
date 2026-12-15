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

// What the server answers for a window that holds no events.
const nothing = { result: { case: 'trends', value: { series: [] } } }

// Held, as the page memoizes both: a new one is a new request, whatever compare says.
const QUERY = buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS)
const RANGE = { from: at(0), to: at(3) }

const tile = (compareTo: CompareTo = 'prior', granularity = Granularity.HOUR) => (
  <TrafficChartTile
    statLabel="Visitors"
    navName="page_view"
    query={QUERY}
    range={RANGE}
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

// Data in the window on screen (Jul 20) and none in any window before it.
const nothingBefore = async (req: QueryRequest) =>
  (startOf(req) ?? 0) < Date.UTC(2026, 6, 19) ? nothing : trends([4, 9, 6, 7])

// The bug this tile exists to fix: the caption and the "via <event>" footer were two separate faint lines
// stacked on each other. Only one <p> may carry both, and only while the comparison has something to say.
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

  it.each([
    ['1y', Granularity.HOUR, 'no data 1 year ago'],
    ['1y', Granularity.WEEK, 'no data 52 weeks ago'],
    ['1w', Granularity.HOUR, 'no data 1 week ago'],
  ] as const)('says so when the %s window held no data (granularity %i)', async (compareTo, granularity, text) => {
    query.mockImplementation(nothingBefore)
    render(tile(compareTo, granularity))
    await waitFor(() => expect(footer()).toBe(`via page_view · ${text}`))
  })

  it('says so when the previous period held no data', async () => {
    query.mockImplementation(async (req: QueryRequest) => (startOf(req) === at(0).getTime() ? trends([4, 9]) : nothing))
    render(tile())
    await waitFor(() => expect(footer()).toBe('via page_view · no data in the previous period'))
  })

  it('says nothing of an earlier window until it has answered', async () => {
    let release: (value: unknown) => void = () => {}
    const yearBack = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) =>
      startOf(req) === at(0).getTime() ? trends([4, 9, 6, 7]) : yearBack,
    )
    render(tile('1y'))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(footer()).toBe('via page_view')

    await act(async () => release(nothing))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))
  })

  // The chart says its own window is empty, so there is nothing to compare.
  it('leaves the footer alone when neither window holds data', async () => {
    query.mockResolvedValue(nothing)
    render(tile('1y'))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(footer()).toBe('via page_view')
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

  // Named off the setting alone, the old answer would call a window that hasn't loaded yet empty.
  it('drops "no data" in the same render when compare turns to another window', async () => {
    query.mockImplementation(nothingBefore)
    const footers: (string | null | undefined)[] = []
    const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
      useLayoutEffect(() => {
        footers.push(footer())
      }, [compareTo])
      return null
    }
    const view = (compareTo: CompareTo) => (
      <>
        {tile(compareTo)}
        <Probe compareTo={compareTo} />
      </>
    )
    const { rerender } = render(view('1y'))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))

    rerender(view('1w'))
    expect(footers.at(-1)).toBe('via page_view')
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 week ago'))
  })

  it.each([
    ['range', { range: { from: at(1), to: at(4) } }],
    ['query', { query: buildTrafficStatQuery('page_view', 'pageviews', InsightType.TRENDS) }],
  ])('drops "no data" in the same render when the %s changes', async (_, change) => {
    query.mockImplementation(nothingBefore)
    const { props } = tile('1y')
    const footers: (string | null | undefined)[] = []
    const Probe = ({ changed }: { changed: boolean }) => {
      useLayoutEffect(() => {
        footers.push(footer())
      }, [changed])
      return null
    }
    const view = (changed: boolean) => (
      <>
        <TrafficChartTile {...props} {...(changed ? change : {})} />
        <Probe changed={changed} />
      </>
    )
    const { rerender } = render(view(false))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))

    rerender(view(true))
    expect(footers.at(-1)).toBe('via page_view')
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))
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
