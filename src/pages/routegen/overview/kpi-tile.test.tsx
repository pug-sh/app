import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  type QueryRequest,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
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

const day = (d: number, year = 2026) => new Date(Date.UTC(year, 6, d))

const trends = {
  result: {
    case: 'trends',
    value: {
      series: [
        create(TrendSeriesSchema, {
          eventKind: 'page_view',
          points: [create(DataPointSchema, { time: timestampFromDate(day(8)), value: 5 })],
        }),
      ],
    },
  },
}

const starts = () =>
  query.mock.calls.map(([req]) => {
    const from = (req as QueryRequest).timeRange?.from
    return from ? timestampDate(from) : undefined
  })

const kpi = (compareTo: CompareTo) => (
  <KpiTile
    title="Event volume"
    via="page_view"
    query={buildTrendsQuery('page_view', AggregationType.TOTAL)}
    globalTimeRange={{ from: day(8), to: day(11) }}
    globalGranularity={Granularity.DAY}
    queryKeyPrefix="test-kpi"
    compareTo={compareTo}
  />
)

describe('the Overview KPI tile', () => {
  it('compares against the window the page picked', async () => {
    query.mockResolvedValue(trends)
    render(kpi('1y'))
    expect(await screen.findByText('vs 1 year ago · page_view')).toBeTruthy()
    expect(starts()).toContainEqual(day(8, 2025))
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
})
