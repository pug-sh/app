import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { showEverything } from '@/test/on-screen'
import type { CompareTo } from '../dashboards/compare-query'
import { buildTrendsQuery } from './analytics-queries'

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

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// None of these compares anything, and the map loads MapLibre. The crawler section reuses the
// breakdown panel's parts, so only the panel itself is stubbed.
vi.mock('./traffic-breakdown-panel', async importOriginal => ({
  ...(await importOriginal<typeof import('./traffic-breakdown-panel')>()),
  TrafficBreakdownPanel: () => null,
}))
vi.mock('./traffic-map-panel', () => ({ TrafficMapPanel: () => null }))
vi.mock('./crawler-table', () => ({ CrawlerTable: () => null }))

const TrafficAnalyticsMode = (await import('./traffic-analytics-mode')).default
const KpiTile = (await import('./kpi-tile')).default

const day = (d: number) => new Date(Date.UTC(2026, 6, d))

const sent = (type: InsightType) =>
  query.mock.calls.map(([req]) => req as QueryRequest).filter(req => req.spec?.insightType === type)
const startOf = (req: QueryRequest) => (req.timeRange?.from ? timestampDate(req.timeRange.from).getTime() : NaN)
const earlier = (type: InsightType) => sent(type).filter(req => startOf(req) < day(8).getTime())
// The session stats' one request, whose comparison window is the four session badges' earlier window.
const sessionStats = () => sent(InsightType.SESSION_STATS)
const comparisonStartOf = (req: QueryRequest) =>
  req.comparisonTimeRange?.from ? timestampDate(req.comparisonTimeRange.from).getTime() : NaN

const answer = async (req: QueryRequest) => {
  if (req.spec?.insightType === InsightType.TRENDS) return { result: { case: 'trends', value: { series: [] } } }
  if (req.spec?.insightType === InsightType.SESSION_STATS)
    return { result: { case: 'sessionStats', value: { metrics: [] } } }
  return { result: { case: 'segmentation', value: { total: 10 } } }
}

// A website with crawler requests, so the crawler section draws its badges too.
const view = (compareTo: CompareTo, range = { from: day(8), to: day(11) }, granularity = Granularity.DAY) => (
  <TrafficAnalyticsMode
    schema={create(GetFilterSchemaResponseSchema, {
      events: [
        { name: 'page_view', count: BigInt(10) },
        { name: 'crawler_request', count: BigInt(10) },
      ],
    })}
    selectedStat="users"
    onSelectStat={() => {}}
    globalTimeRange={range}
    globalGranularity={granularity}
    compareTo={compareTo}
  />
)

// Visitors, Pageviews, four crawler purposes and the visits from AI each ask for their own earlier window. The four
// session badges share the session stats' one request.
const OWN_BADGES = 7
// The traffic chart and the crawler chart.
const DASHED_LINES = 2

// Every badge and dashed line asks for its comparison window, so each could drift to a window of its own.
describe('one compare setting', () => {
  beforeEach(() => showEverything())
  afterEach(() => vi.unstubAllGlobals())

  it('moves both dashed lines and every badge on the page to the same window', async () => {
    query.mockImplementation(answer)
    render(view('1w'))
    await waitFor(() => {
      expect(earlier(InsightType.SEGMENTATION)).toHaveLength(OWN_BADGES)
      expect(earlier(InsightType.TRENDS)).toHaveLength(DASHED_LINES)
      expect(sessionStats()).toHaveLength(1)
    })
    const windows = [
      ...earlier(InsightType.SEGMENTATION).map(startOf),
      ...earlier(InsightType.TRENDS).map(startOf),
      ...sessionStats().map(comparisonStartOf),
    ]
    expect(new Set(windows)).toEqual(new Set([day(1).getTime()]))
  })

  it('asks for no earlier window when compare is off', async () => {
    query.mockImplementation(answer)
    render(view('off'))
    await waitFor(() => {
      expect(sent(InsightType.SEGMENTATION).length).toBeGreaterThanOrEqual(OWN_BADGES)
      expect(sessionStats()).toHaveLength(1)
    })
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(earlier(InsightType.SEGMENTATION)).toEqual([])
    expect(earlier(InsightType.TRENDS)).toEqual([])
    expect(sessionStats()[0].comparisonTimeRange).toBeUndefined()
  })

  // The crawler chart is drawn by the same tile, and what is usual is about visitors.
  it('asks what is usual for the chart on top alone', async () => {
    query.mockImplementation(answer)
    render(view('off', { from: day(8), to: day(9) }, Granularity.HOUR))
    await waitFor(() => expect(sent(InsightType.TRENDS).length).toBeGreaterThanOrEqual(DASHED_LINES))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    const events = sent(InsightType.USUAL_RANGE).map(req => req.spec?.events.map(({ event }) => event?.kind))
    expect(events).toEqual([['page_view']])
  })
})

// Product analytics draws its numbers with a dashboard's tile. Compared whole, a day picked in the calendar would read
// as a fall until midnight.
it('compares a number of Product analytics only as far as its day has gone', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => void vi.useRealTimers())
  vi.setSystemTime(Date.UTC(2026, 6, 8, 9, 17))
  query.mockReset().mockImplementation(answer)
  render(
    <KpiTile
      title="Event volume"
      via="page_view"
      query={buildTrendsQuery('page_view', AggregationType.TOTAL)}
      range={{ from: day(8), to: new Date(day(9).getTime() - 1) }}
      granularity={Granularity.HOUR}
      queryKeyPrefix="test-volume"
      compareTo="prior"
    />,
  )
  await waitFor(() => expect(earlier(InsightType.TRENDS)).toHaveLength(1))
  expect(earlier(InsightType.TRENDS)[0].timeRange).toMatchObject({
    from: timestampFromDate(day(7)),
    to: timestampFromDate(new Date(Date.UTC(2026, 6, 7, 9, 17))),
  })
})
