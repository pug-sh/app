import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { type QueryRequest, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { eventKinds } from '@/lib/chart-query-label'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { asks, opened } from '@/test/insights-address'
import { showEverything } from '@/test/on-screen'
import type { CompareTo } from '../dashboards/compare-query'

const { getFilterSchema, query } = vi.hoisted(() => ({ getFilterSchema: vi.fn(), query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({ getFilterSchema, query }) }
})

const AnalyticsMode = (await import('./analytics-mode')).default
const { fetchOverviewSchemaAtom } = await import('./overview.atoms')

beforeEach(() => {
  showEverything()
  const events = ['page_view', 'signup', 'purchase'].map((name, index) => ({ name, count: BigInt(9 - index) }))
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  query.mockReset().mockResolvedValue(create(QueryResponseSchema))
})
afterEach(() => vi.unstubAllGlobals())

const { LAST_30_DAYS, LAST_90_DAYS } = TimeRangePreset
const ALL = ['Open in Insights', 'See events', 'See people']

// Each tile, with the events it counts and the dates it covers while the page has none picked.
const TILES: [title: string, counts: string[], own: TimeRangePreset, items?: string[]][] = [
  ['Avg daily active users', ['page_view'], LAST_30_DAYS],
  ['Event volume', ['page_view'], LAST_30_DAYS],
  ['Avg daily events per user', ['page_view'], LAST_30_DAYS],
  ['New signups', ['signup'], LAST_30_DAYS],
  ['Conversions', ['purchase'], LAST_30_DAYS],
  ['Activity by country', ['page_view'], LAST_30_DAYS],
  ['Active users trend', ['page_view'], LAST_90_DAYS],
  ['Auto funnel', ['page_view', 'signup', 'purchase'], LAST_30_DAYS, ['Open in Insights', 'See events']],
  ['Conversion trend', ['purchase'], LAST_90_DAYS],
  ['Platform breakdown', ['page_view'], LAST_30_DAYS],
  ['Traffic source', ['page_view'], LAST_30_DAYS],
  ['Most frequent events', [], LAST_90_DAYS],
]

const renderProduct = async (range?: TimeRange, compareTo: CompareTo = 'off') => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
  await store.set(fetchOverviewSchemaAtom)
  render(
    <Provider store={store}>
      <AnalyticsMode globalTimeRange={range} globalGranularity={undefined} compareTo={compareTo} />
    </Provider>,
  )
}

// What a tile's query asks for, and the window it asks over.
const asked = ({ spec, timeRange, granularity }: QueryRequest) => ({
  spec: spec && asks(spec),
  timeRange: timeRange?.from &&
    timeRange.to && { from: timestampDate(timeRange.from), to: timestampDate(timeRange.to) },
  granularity,
})

const PICKED = { from: new Date('2026-05-04T00:00:00Z'), to: new Date('2026-05-10T23:59:59.999Z') }

it.each([
  ['their own dates', undefined],
  ["the page's dates", PICKED],
])('links every product tile to what it counts, over %s', async (_, range) => {
  await renderProduct(range)
  for (const [title, counts, own, items = ALL] of TILES) {
    fireEvent.click(screen.getByRole('button', { name: `Tile menu: ${title}` }))
    const links = (await screen.findAllByRole('menuitem')) as HTMLAnchorElement[]
    expect(links.map(({ textContent }) => textContent)).toEqual(items)

    const [insights, events] = links.map(({ href }) => new URL(href).search.slice(1))
    const { spec, timeRange, granularity } = opened(insights)
    expect(eventKinds(spec)).toEqual(counts)
    expect(timeRange?.from).toEqual((range ?? resolveDashboardTimeRangePreset(own)).from)
    expect(readFilterQueryParams(`?${events}`).timeRange).toEqual(timeRange)

    // The tile asked for the same, though a breakdown asks for more of its values than Insights draws. An address
    // always says how its filters join, even with none.
    const { breakdownLimit: _limit, filterGroupsOperator: _joined, ...asksFor } = asks(spec)
    await waitFor(() => {
      const sent = query.mock.calls.map(([request]) => asked(request))
      expect(sent).toContainEqual({ spec: expect.objectContaining(asksFor), timeRange, granularity })
    })

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  }
})

const insightsOf = async (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Tile menu: ${title}` }))
  const { href } = (await screen.findByRole('menuitem', { name: 'Open in Insights' })) as HTMLAnchorElement
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  return readFilterQueryParams(new URL(href).search)
}

it('opens each product tile in the form that it has here', async () => {
  await renderProduct()
  const views: Record<string, string> = {}
  for (const [title] of TILES) views[title] = (await insightsOf(title)).look.view
  const bars = { 'Platform breakdown': 'bar-stacked', 'Traffic source': 'bar-stacked' }
  expect(views).toEqual({ ...Object.fromEntries(TILES.map(([title]) => [title, 'line'])), ...bars })
})

// Insights knows no other earlier period than the one just before.
it.each([
  ['prior', true],
  ['1y', false],
  ['off', false],
] as const)('opens a number beside the period before only where it is compared with that: %s', async (to, beside) => {
  await renderProduct(undefined, to)
  expect((await insightsOf('Event volume')).comparePrior).toBe(beside)
  // It has no comparison here either.
  expect((await insightsOf('Active users trend')).comparePrior).toBe(false)
})
