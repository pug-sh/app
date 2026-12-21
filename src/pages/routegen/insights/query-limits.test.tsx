import { create } from '@bufbuild/protobuf'
import { render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType, InsightType, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { DEFAULT_USER_FLOW_CONFIG } from './user-flow'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Insights = (await import('./index.page')).default

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const filters = (n: number) =>
  Array.from({ length: n }, (_, i) => createFilter(`p${i}`, PropertySource.CUSTOM, FilterOperator.EQUALS, 'v'))
const rows = (n: number, rowFilters = filters(0)) =>
  Array.from({ length: n }, (_, i) => ({ kind: `event_${i}`, filters: rowFilters, aggregation: AggregationType.TOTAL }))

const open = (...params: string[]) => {
  window.history.replaceState(null, '', `/insights?${params.join('&')}`)
  render(<Insights />)
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query
    .mockReset()
    .mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series: [] } } }))
})

// A full list's add button: disabled, with its limit as the description a screen reader reads out.
const full = async (name: string, limit: string) => {
  const button = await screen.findByRole('button', { name, description: limit })
  return button.getAttribute('aria-disabled') === 'true'
}

describe('adding to a chart at its limits', () => {
  it('stops adding events at 50', async () => {
    open(param('ef', rows(50)))
    expect(await full('Event', 'Up to 50 events')).toBeTruthy()
  })

  it('lets a chart of 49 events take one more', async () => {
    open(param('ef', rows(49)))
    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(screen.queryByRole('button', { description: /^Up to/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Event' })).toBeTruthy()
  })

  it('stops a funnel at 20 steps', async () => {
    open(param('ef', rows(20)), `it=${InsightType.FUNNEL}`)
    expect(await full('Event', 'Up to 20 steps')).toBeTruthy()
  })

  it('keeps the first 20 steps of a funnel it opens on, and says so', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open(param('ef', rows(22)), `it=${InsightType.FUNNEL}`)

    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(query.mock.lastCall?.[0].spec.events).toHaveLength(20)
    expect(warning).toHaveBeenCalledWith('A funnel can have at most 20 steps. Kept the first 20.', expect.anything())
  })

  it('stops adding filters at 50', async () => {
    open(param('ef', rows(1)), param('pf', filters(50)))
    expect(await full('Filter', 'Up to 50 filters')).toBeTruthy()
  })

  it('lets a chart of 49 filters take one more', async () => {
    open(param('ef', rows(1)), param('pf', filters(49)))
    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(screen.queryByRole('button', { description: /^Up to/ })).toBeNull()
  })

  it('stops adding filters to an event at 50 of its own', async () => {
    open(param('ef', rows(1, filters(50))))
    expect(await full('Filter', 'Up to 50 filters')).toBeTruthy()
  })
})

describe('the charts with a fixed shape', () => {
  // A retention chart is a cohort event and a return event, so a third has no place to go, and no reason to give.
  it('offers no third event to retention', async () => {
    open(param('ef', rows(2)), `it=${InsightType.RETENTION}`)
    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
    expect(screen.queryByRole('button', { description: /^Up to/ })).toBeNull()
  })

  it("stops adding filters to a user flow's scope at 50", async () => {
    const flow = { ...DEFAULT_USER_FLOW_CONFIG, scope: { kind: 'signup', filters: filters(50) } }
    open(`it=${InsightType.USER_FLOW}`, param('uf', flow))
    expect(await full('Filter', 'Up to 50 filters')).toBeTruthy()
  })
})

describe('a chart over a limit', () => {
  it('is not sent, and says why', async () => {
    open(param('ef', rows(1)), param('pf', filters(51)))

    expect(await screen.findByText('A chart can have at most 50 filters.')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(query).not.toHaveBeenCalled()
  })
})
