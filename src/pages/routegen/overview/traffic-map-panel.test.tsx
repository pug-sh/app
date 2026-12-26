import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query: () => new Promise(() => {}) }) }
})

// Not the zone the tests run in, whose midnight would do for the project's.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectTimezoneAtom: atom('Asia/Kolkata') }
})

vi.mock('@/components/activity-map-view', () => ({ ActivityMapView: () => null }))

const { TrafficMapPanel } = await import('./traffic-map-panel')

const RANGE = { from: new Date('2026-01-01T06:00:00Z'), to: new Date('2026-01-02T06:00:00Z') }

const openMenu = async () => {
  render(
    <TrafficMapPanel
      nav={{ kind: 'page_view', name: 'page_view' }}
      footer="pageviews by country"
      range={RANGE}
      granularity={Granularity.DAY}
      filters={[createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')]}
      onAddFilter={() => {}}
      queryKeyPrefix="test-map"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu: Map' }))
  await screen.findByRole('menu')
  return (name: string) => {
    const { href } = screen.getByRole('menuitem', { name }) as HTMLAnchorElement
    return readFilterQueryParams(new URL(href).search)
  }
}

// The map leaves the page's own country out, so every country stays in view and in reach of a click.
it("charts every country, and lists the events and people of the page's", async () => {
  const opens = await openMenu()
  expect(opens('Open in Insights').propFilters).toEqual([])
  const india = [{ property: '$country', value: 'IN' }]
  expect(opens('See events').propFilters).toMatchObject(india)
  expect(opens('See people').eventFilters).toMatchObject([{ filters: india }])
})

it("lists events from the start of the first day, in the project's zone", async () => {
  const opens = await openMenu()
  expect(opens('See events').timeRange).toEqual({ from: new Date('2025-12-31T18:30:00Z'), to: RANGE.to })
})
