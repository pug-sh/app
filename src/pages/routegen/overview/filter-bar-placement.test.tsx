import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { createFilter } from '@/components/event-filters/filter-model'

// The modules below import the RPC atoms, and the real ones throw at import without VITE_API_BASE_URL.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({}) }
})

// Each panel queries the server, and none of them is what this file is about: only the page around them.
vi.mock('./traffic-breakdown-panel', () => ({ TrafficBreakdownPanel: () => null }))
vi.mock('./traffic-chart-tile', () => ({ TrafficChartTile: () => null }))
vi.mock('./traffic-map-panel', () => ({ TrafficMapPanel: () => null }))
vi.mock('./traffic-stat-strip', () => ({ TrafficStatStrip: () => null }))

const TrafficAnalyticsMode = (await import('./traffic-analytics-mode')).default

const country = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')

afterEach(() => window.history.replaceState(null, '', '/'))

// A website, so the crawler section shows too, as the setup hint: it makes no request.
const renderFiltered = () => {
  window.history.replaceState(null, '', `/?pf=${encodeURIComponent(JSON.stringify([country]))}`)
  render(
    <TrafficAnalyticsMode
      schema={create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(10) }] })}
      selectedStat="users"
      onSelectStat={() => {}}
      globalTimeRange={undefined}
      globalGranularity={undefined}
      compareTo="prior"
    />,
  )
}

describe('the traffic filter bar', () => {
  // happy-dom lays nothing out, so this pins the structure that decides where the bar sticks: a sticky
  // element stays on screen only while its parent does. In the stats section it left as the breakdowns,
  // where filters are added, came into view.
  it('stays up over every panel its filters narrow', () => {
    renderFiltered()
    const bar = screen.getByText('Filters').parentElement
    expect(bar?.classList).toContain('sticky')
    expect(bar?.parentElement).toContain(screen.getByText('Breakdowns'))
  })

  // The crawler section isn't filtered by it, and carries a bar of its own that sticks at the same top.
  it('leaves before the crawler section', () => {
    renderFiltered()
    const bar = screen.getByText('Filters').parentElement
    expect(bar?.parentElement).not.toContain(screen.getByText('AI and search crawlers'))
  })
})
