import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { Granularity, type QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { readPropFiltersParam } from '@/hooks/use-filter-query-params'
import { showEverything } from '@/test/on-screen'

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

// The lists are what picks visits, and each of the others has tests of its own.
vi.mock('./traffic-chart-tile', () => ({ TrafficChartTile: () => null }))
vi.mock('./traffic-map-panel', () => ({ TrafficMapPanel: () => null }))
vi.mock('./traffic-stat-strip', () => ({ TrafficStatStrip: () => null }))

const TrafficAnalyticsMode = (await import('./traffic-analytics-mode')).default

const RANGE = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-02T00:00:00Z') }
const { AUTO, SESSION_ENTRY } = PropertySource
const is = (property: string, source: PropertySource, value: string) =>
  createFilter(property, source, FilterOperator.EQUALS, value)

// Every list has one row, named after its property.
const nameOf = (property = '') => (property === '$pathname' ? '/search' : `some${property.slice(1)}`)

beforeEach(() => {
  showEverything()
  query.mockImplementation(async ({ spec }: QueryRequest) => {
    if (spec?.topK) {
      return {
        result: { case: 'topK', value: { rows: [{ dimensionValue: nameOf(spec.topK.property), value: 5 }] } },
      }
    }
    const property = spec?.breakdowns[0]?.property ?? ''
    const points = [{ time: timestampFromDate(RANGE.from), value: 5 }]
    return {
      result: { case: 'trends', value: { series: [{ breakdown: { [property]: nameOf(property) }, points }] } },
    }
  })
})

afterEach(() => {
  query.mockReset()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const open = (...filters: ActiveFilter[]) => {
  if (filters.length > 0) {
    window.history.replaceState(null, '', `/?pf=${encodeURIComponent(JSON.stringify(filters))}`)
  }
  render(
    <TrafficAnalyticsMode
      schema={create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(10) }] })}
      selectedStat="users"
      onSelectStat={() => {}}
      globalTimeRange={RANGE}
      globalGranularity={Granularity.DAY}
      compareTo="prior"
    />,
  )
}

const chips = () => screen.queryAllByTitle('Remove filter').map(chip => chip.textContent)

// What each question since the last look was narrowed by.
const asked = () => {
  const filters = query.mock.calls.map(([{ spec }]) =>
    (spec?.filterGroups ?? []).flatMap(({ filters }: { filters: { property: string; source: PropertySource }[] }) =>
      filters.map(({ property, source }) => [property, source]),
    ),
  )
  query.mockClear()
  return filters
}

it('narrows every other list to the visits that began on the page clicked in Entry', async () => {
  open()
  fireEvent.click(screen.getByRole('button', { name: 'Entry' }))
  const row = await screen.findByRole('button', { name: /^\/search/ })
  asked()

  fireEvent.click(row)
  expect(chips()).toEqual(['Entry page/search'])
  fireEvent.click(screen.getByRole('button', { name: 'Exit' }))
  // The tab Exit, and the lists of sources, locations, devices and events.
  await waitFor(() => expect(query).toHaveBeenCalledTimes(5))
  expect(asked()).toEqual(Array.from({ length: 5 }, () => [['$pathname', SESSION_ENTRY]]))
  expect(readPropFiltersParam().filters).toEqual([is('$pathname', SESSION_ENTRY, '/search')])

  fireEvent.click(screen.getByTitle('Remove filter'))
  expect(chips()).toEqual([])
})

it("reads an older link's source as the one that visits began with", async () => {
  open(is('$referrerDomain', AUTO, 'google.com'), is('$country', AUTO, 'IN'))
  expect(chips()).toEqual(['Referrergoogle.com', 'CountryIndia'])
  expect(readPropFiltersParam().filters).toEqual([
    is('$referrerDomain', SESSION_ENTRY, 'google.com'),
    is('$country', AUTO, 'IN'),
  ])
  await waitFor(() => expect(query).toHaveBeenCalledTimes(5))
  expect(asked()).toContainEqual([
    ['$referrerDomain', SESSION_ENTRY],
    ['$country', AUTO],
  ])
})
