import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { msg } from '@lingui/core/macro'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

// The RPC atom builds a real ConnectRPC client at read time. Swap it for a hand-held fake so a test
// decides when a query resolves: the only way to observe a tab switch while one is still in flight.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

// useTrafficQuery reads both of these off the active project, which no test bootstraps.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

// Type-only, so it's erased and can't defeat the mocks above by evaluating the module early.
import type { BreakdownPanelConfig } from './traffic-breakdown-panel'

const { TrafficBreakdownPanel } = await import('./traffic-breakdown-panel')
const { trafficPanels } = await import('./traffic-panels')

// Two `property` tabs, which is the case that breaks: both read a topK result, so the previous tab's rows
// map cleanly under the next one. No `valueKind`, to keep flag/brand icon assets out of the render.
const CONFIG: BreakdownPanelConfig = {
  title: msg`Sources`,
  footer: msg`by referrer / UTM`,
  tabs: [
    {
      id: 'referrer',
      label: msg`Referrer`,
      source: 'property',
      property: '$referrerDomain',
      metric: AggregationType.TOTAL,
    },
    { id: 'source', label: msg`Source`, source: 'property', property: '$utmSource', metric: AggregationType.TOTAL },
  ],
}

const RANGE = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-02T00:00:00Z') }

// A query whose resolution this test controls, so a tab can change while it's still in flight.
// useDebouncedQuery fires on a timer, so settling has to wait for the call to actually arrive.
const deferredQuery = () => {
  let settle!: (value: unknown) => void
  let called!: () => void
  const arrived = new Promise<void>(resolve => (called = resolve))
  query.mockImplementationOnce(() => {
    called()
    return new Promise(resolve => (settle = resolve))
  })
  return async (...labels: string[]) => {
    await arrived
    settle({
      result: { case: 'topK', value: { rows: labels.map((label, i) => ({ dimensionValue: label, value: 10 - i })) } },
    })
  }
}

const renderPanel = ({
  config = CONFIG,
  onAddFilter = vi.fn(),
  filters = [] as ActiveFilter[],
  eventHref = undefined as ((kind: string) => string | undefined) | undefined,
} = {}) =>
  render(
    <TrafficBreakdownPanel
      config={config}
      nav={{ kind: 'page_view', name: 'page_view' }}
      range={RANGE}
      granularity={Granularity.DAY}
      queryKeyPrefix="test-panel"
      filters={filters}
      onAddFilter={onAddFilter}
      eventHref={eventHref}
    />,
  )

beforeEach(() => {
  query.mockReset()
})

describe('TrafficBreakdownPanel', () => {
  it('does not claim "No data" while the first query is still in flight', async () => {
    const settleFirst = deferredQuery()
    renderPanel()

    expect(screen.queryByText('No data')).toBeNull()
    // The tab, and the column's heading over the grey rows.
    expect(screen.queryAllByText('Referrer')).toHaveLength(2)

    await settleFirst('referrer.example')
    await waitFor(() => expect(screen.getByText('referrer.example')).toBeTruthy())
  })

  it('still reports "No data" once a query settles empty', async () => {
    const settleFirst = deferredQuery()
    renderPanel()

    await settleFirst()
    await waitFor(() => expect(screen.getByText('No data')).toBeTruthy())
  })

  it("names each tab's empty bucket for that tab's property", async () => {
    const settleReferrer = deferredQuery()
    renderPanel()
    await settleReferrer('referrer.example', '')
    await waitFor(() => expect(screen.getByText('(no referrer)')).toBeTruthy())

    const settleSource = deferredQuery()
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    await settleSource('newsletter', '')
    await waitFor(() => expect(screen.getByText('(not set)')).toBeTruthy())
    expect(screen.queryByText('(no referrer)')).toBeNull()
  })

  // The regression: useDebouncedQuery deliberately retains `data` across a key change, so on switching
  // Referrer -> Source the previous tab's rows stayed rendered under the new tab, and stayed clickable,
  // with onRowClick already pointing at $utmSource. One click filed a referrer domain as a UTM source.
  it("drops the previous tab's rows while the new tab's query is in flight", async () => {
    const settleReferrer = deferredQuery()
    renderPanel()
    await settleReferrer('referrer.example')
    await waitFor(() => expect(screen.getByText('referrer.example')).toBeTruthy())

    const settleSource = deferredQuery()
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))

    expect(screen.queryByText('referrer.example')).toBeNull()

    await settleSource('newsletter')
    await waitFor(() => expect(screen.getByText('newsletter')).toBeTruthy())
    expect(screen.queryByText('referrer.example')).toBeNull()
  })
})

// On a multi-page site only a visit's first page names the site that sent it. Counted per page view, a visitor from
// Google who opens a second page is under "(no referrer)" too.
describe('the web Referrer tab', () => {
  const { sources } = trafficPanels('page_view')

  const answerVisits = (visitsByReferrer: Record<string, number>) =>
    query.mockResolvedValue(
      create(QueryResponseSchema, {
        result: {
          case: 'trends',
          value: {
            series: Object.entries(visitsByReferrer).map(([domain, value]) => ({
              eventKind: 'page_view',
              breakdown: { $referrerDomain: domain },
              points: [{ time: timestampFromDate(RANGE.from), value }],
            })),
          },
        },
      }),
    )

  it('asks for visits by the referrer of their first page view', async () => {
    answerVisits({ 'google.com': 3 })
    renderPanel({ config: sources })
    await waitFor(() => expect(query).toHaveBeenCalled())

    const { spec } = query.mock.calls[0][0] as QueryRequest
    expect(spec?.insightType).toBe(InsightType.TRENDS)
    expect(spec?.session?.metric).toBe(SessionMetric.ENTRY)
    expect(spec?.session?.scope?.kind).toBe('page_view')
    expect(spec?.breakdowns.map(({ property }) => property)).toEqual(['$referrerDomain'])
  })

  // 100 visits: 50 from Google, one from each of 49 more sites, and one the server folded into its overflow row.
  it('gives a referrer its share of every visit, the folded ones included', async () => {
    const sites = Array.from({ length: 49 }, (_, i) => [`site-${i}.example`, 1])
    answerVisits({ 'google.com': 50, ...Object.fromEntries(sites), $others: 1 })
    renderPanel({ config: sources })

    expect((await screen.findByRole('button', { name: /google\.com/ })).textContent).toContain('50.0%')
  })

  it('filters the view by the domain clicked, and offers none for visits without one', async () => {
    answerVisits({ 'google.com': 3, '': 1 })
    const onAddFilter = vi.fn()
    renderPanel({ config: sources, onAddFilter })

    fireEvent.click(await screen.findByRole('button', { name: /google\.com/ }))
    expect(onAddFilter).toHaveBeenCalledWith('$referrerDomain', 'google.com')
    expect(screen.getByText('(no referrer)').closest('button')).toBeNull()
  })

  it("leads a referrer with its site's icon", async () => {
    answerVisits({ 'google.com': 3 })
    renderPanel({ config: sources })

    const row = await screen.findByRole('button', { name: /google\.com/ })
    expect(row.querySelector('img')?.src).toContain('google.com')
  })
})

describe("a list's links", () => {
  const linkOf = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu: Sources' }))
    const item = (await screen.findByRole('menuitem', { name })) as HTMLAnchorElement
    const read = readFilterQueryParams(new URL(item.href).search)
    fireEvent.keyDown(item, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    return read
  }

  it('open the tab and the metric on screen, before the list has loaded', async () => {
    query.mockReturnValue(new Promise(() => {}))
    renderPanel()
    expect(await linkOf('Open in Insights')).toMatchObject({
      topK: { property: '$referrerDomain', metric: AggregationType.TOTAL },
      timeRange: RANGE,
      granularity: Granularity.DAY,
    })

    fireEvent.click(screen.getByText('Source'))
    fireEvent.click(screen.getByRole('button', { name: 'Pageviews' }))
    expect((await linkOf('Open in Insights')).topK).toMatchObject({
      property: '$utmSource',
      metric: AggregationType.UNIQUE_USERS,
    })
  })

  it("leave the page's filter on the list's own property out of its chart, and keep it for events and people", async () => {
    query.mockResolvedValue({ result: { case: 'topK', value: { rows: [] } } })
    renderPanel({ filters: [createFilter('$referrerDomain', PropertySource.AUTO, FilterOperator.EQUALS, 'x.dev')] })

    expect((await linkOf('Open in Insights')).propFilters).toEqual([])
    expect((await linkOf('See events')).propFilters).toHaveLength(1)
    expect((await linkOf('See people')).eventFilters[0].filters).toHaveLength(1)
  })
})

describe('the Events list', () => {
  it('links each event to its chart, and leaves the rest of them plain', async () => {
    const rows = [
      { dimensionValue: 'signup', value: 5 },
      { dimensionValue: 'too_long_to_chart', value: 4 },
      { dimensionValue: '$others', value: 9, isOthers: true },
    ]
    query.mockResolvedValue({ result: { case: 'topK', value: { rows } } })
    renderPanel({
      config: trafficPanels('page_view').events,
      eventHref: kind => (kind === 'too_long_to_chart' ? undefined : `/insights?kind=${kind}`),
    })

    const row = (await screen.findByText('signup')).closest('a')
    expect(row?.getAttribute('href')).toBe('/insights?kind=signup')
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByText('(others)')).toBeTruthy()
  })
})
