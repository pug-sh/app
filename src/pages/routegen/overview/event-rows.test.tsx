import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { showEverything } from '@/test/on-screen'

const { query, trackFeature } = vi.hoisted(() => ({ query: vi.fn(), trackFeature: vi.fn() }))

vi.mock('@/analytics/pug', () => ({ trackFeature, trackEvent: vi.fn(), analyticsEnabled: false }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})

// Only the lists are what this file is about.
vi.mock('./traffic-chart-tile', () => ({ TrafficChartTile: () => null }))
vi.mock('./traffic-map-panel', () => ({ TrafficMapPanel: () => null }))
vi.mock('./traffic-stat-strip', () => ({ TrafficStatStrip: () => null }))

const TrafficAnalyticsMode = (await import('./traffic-analytics-mode')).default

const RANGE = { from: new Date('2026-01-01T09:00:00Z'), to: new Date('2026-01-02T21:30:00Z') }
const country = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

it("opens an event's chart over the page's dates and filters", async () => {
  showEverything()
  query.mockImplementation(async ({ spec }: QueryRequest) => {
    const rows =
      spec?.topK?.dimension === TopKQuery_Dimension.EVENT_KIND ? [{ dimensionValue: 'R&D "signup"', value: 5 }] : []
    return { result: { case: 'topK', value: { rows } } }
  })
  window.history.replaceState(null, '', `/?pf=${encodeURIComponent(JSON.stringify([country]))}`)
  render(
    <TrafficAnalyticsMode
      schema={create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(10) }] })}
      selectedStat="users"
      onSelectStat={() => {}}
      globalTimeRange={RANGE}
      globalGranularity={Granularity.HOUR}
      compareTo="prior"
    />,
  )

  const row = (await screen.findByText('R&D "signup"')).closest('a')
  if (!row) throw new Error('the event has no link')
  expect(readFilterQueryParams(new URL(row.href).search)).toMatchObject({
    insightType: InsightType.TRENDS,
    // The list counts events, so the chart does too.
    eventFilters: [{ kind: 'R&D "signup"', aggregation: AggregationType.TOTAL, filters: [] }],
    propFilters: [{ property: '$country', value: 'IN' }],
    timeRange: RANGE,
    granularity: Granularity.HOUR,
  })

  fireEvent.click(row)
  expect(window.location.pathname).toBe('/insights')
  expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
  expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
    featureId: 'overview.event_open_insights',
    featureName: 'Open event in Insights',
  })
})
