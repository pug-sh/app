import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { ComparePeriod, DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType, type QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { showEverything } from '@/test/on-screen'
import { RETURN_BY_CAMPAIGN } from '@/test/retention-answers'
import { BREAKDOWN_RESPONSE_LIMIT } from './constants'
import type { InsightTileView } from './insight-tile-view'

const { queryRPC, getFilterSchema, emptyQualifiers, shareMeta, spendProperties } = vi.hoisted(() => ({
  queryRPC: vi.fn(async (_query: QueryRequest) => ({ result: { case: undefined } })),
  getFilterSchema: vi.fn(),
  emptyQualifiers: new Map<string, string | undefined>(),
  shareMeta: new Map<string, string>(),
  spendProperties: new Map<string, readonly string[] | undefined>(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query: queryRPC, getFilterSchema }) }
})
// Partial: each tile's notes provider reads the active project and role, and with none set reads no notes.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))
vi.mock('@/components/share-chart-button', () => ({
  ShareChartButton: ({ fallbackName, meta }: { fallbackName: string; meta: string }) => {
    shareMeta.set(fallbackName, meta)
    return null
  },
}))
vi.mock('./insight-tile-view', () => ({
  InsightTileView: ({ tile, emptyQualifier, spendHas }: ComponentProps<typeof InsightTileView>) => {
    if (!tile) return null
    emptyQualifiers.set(tile.id, emptyQualifier)
    spendProperties.set(tile.id, spendHas)
    return null
  },
}))

const { DashboardGrid } = await import('./grid')

const range = { from: new Date('2026-10-01T00:00:00Z'), to: new Date('2026-10-08T00:00:00Z') }

beforeEach(showEverything)

describe('dashboard filters in tile RPCs', () => {
  it('filters every tile and its comparison, then reruns the original queries when cleared', async () => {
    const tiles = ['signup', 'purchase'].map((kind, i) =>
      create(DashboardTileSchema, {
        id: kind,
        compare: i === 0 ? ComparePeriod.PRIOR : ComparePeriod.UNSPECIFIED,
        content: {
          case: 'insight',
          value: {
            spec: {
              insightType: InsightType.TRENDS,
              events: [{ event: { kind, filters: [{ property: 'local', operator: FilterOperator.IS_SET }] } }],
              filterGroups: [{ filters: [{ property: 'saved', operator: FilterOperator.IS_SET }] }],
            },
          },
        },
      }),
    )
    const before = structuredClone(tiles)
    const filters = [createFilter('tenant', PropertySource.PROFILE, FilterOperator.EQUALS, 'acme')]
    const view = (globalFilters: typeof filters) => (
      <Provider>
        <DashboardGrid
          tiles={tiles}
          globalTimeRange={range}
          globalGranularity={Granularity.DAY}
          globalFilters={globalFilters}
        />
      </Provider>
    )
    const { rerender } = render(view(filters))
    await waitFor(() => expect(queryRPC).toHaveBeenCalledTimes(3))
    for (const [query] of queryRPC.mock.calls) {
      expect(query.spec?.filterGroups.flatMap(group => group.filters).map(filter => filter.property)).toEqual([
        'saved',
        'tenant',
      ])
      expect(query.spec?.events[0].event?.filters[0].property).toBe('local')
    }
    expect(queryRPC.mock.calls.filter(([query]) => query.spec?.events[0].event?.kind === 'signup')).toHaveLength(2)
    rerender(view([]))
    await waitFor(() => expect(queryRPC).toHaveBeenCalledTimes(6))
    for (const [query] of queryRPC.mock.calls.slice(3)) {
      expect(query.spec?.filterGroups.flatMap(group => group.filters).map(filter => filter.property)).toEqual(['saved'])
    }
    expect(tiles).toEqual(before)
  })
})

// The server lists pug's own properties for every event, with a count of 0 where none has them.
describe('a tile that divides by another event', () => {
  const LISTED = {
    autoPropertyKeys: [{ name: '$country' }, { name: '$utmMedium' }],
    customPropertyKeys: [
      { name: 'amount', count: 20n },
      { name: 'campaign', count: 20n },
    ],
  }
  // Split by country, which pug takes that event to call the same.
  const { retentionSpend } = RETURN_BY_CAMPAIGN.spec
  const spec = {
    ...RETURN_BY_CAMPAIGN.spec,
    breakdowns: [{ property: '$country' }],
    breakdownLimit: BREAKDOWN_RESPONSE_LIMIT,
    retentionSpend: { ...retentionSpend, breakdownProperties: ['$country'] },
  }
  const tile = create(DashboardTileSchema, {
    id: 'return',
    displayName: 'Return',
    content: { case: 'insight', value: { spec } },
  })
  const is = (property: string, value: string) =>
    createFilter(property, PropertySource.AUTO, FilterOperator.EQUALS, value)
  const board = [is('$utmCampaign', 'spring'), is('$country', 'IN'), is('$utmMedium', 'cpc')]
  const view = (globalFilters: typeof board) => (
    <Provider>
      <DashboardGrid
        tiles={[tile]}
        globalTimeRange={range}
        globalGranularity={Granularity.DAY}
        globalFilters={globalFilters}
      />
    </Provider>
  )
  const onSpend = () =>
    queryRPC.mock.lastCall?.[0].spec?.retentionSpend?.event?.filters.map(({ property, value }) => [property, value])

  let answer: { list: (listed: MessageInitShape<typeof GetFilterSchemaResponseSchema>) => void; fail: () => void }
  beforeEach(() => {
    clearSchemaCache()
    queryRPC.mockClear()
    getFilterSchema.mockReset().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answer = {
            list: listed => resolve(create(GetFilterSchemaResponseSchema, listed)),
            fail: () => reject(new Error('down')),
          }
        }),
    )
  })
  const settle = () => act(async () => {})

  it('waits until it is known what that event has, and filters it by nothing else', async () => {
    render(view(board))
    await settle()
    expect(getFilterSchema.mock.calls.map(([request]) => request)).toEqual([{ eventKind: 'ad_spend' }])
    expect(queryRPC).not.toHaveBeenCalled()

    await act(async () => answer.list(LISTED))
    await waitFor(() => expect(queryRPC).toHaveBeenCalledTimes(1))
    expect(onSpend()).toEqual([['campaign', 'spring']])
    expect(spendProperties.get('return')).toEqual(['amount', 'campaign'])
  })

  const openMenu = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
    await screen.findByRole('menu')
  }
  const link = () => screen.queryByRole<HTMLAnchorElement>('menuitem', { name: 'Open in Insights' })
  const linked = () => readFilterQueryParams(new URL(link()?.href ?? '').search).retention.spend.filters

  it('leads to Insights once it asks, with the same filters', async () => {
    render(view(board))
    await settle()
    await openMenu()
    expect(link()).toBeNull()
    await act(async () => answer.list(LISTED))
    expect(linked()).toMatchObject([{ property: 'campaign', value: 'spring' }])
  })

  // The list is kept for five minutes. A menu that asked for it again would lead to other numbers meanwhile.
  it('leads there with the same filters later on, without asking again', async () => {
    render(view(board))
    await settle()
    await act(async () => answer.list(LISTED))
    clearSchemaCache()
    await openMenu()
    expect(linked()).toMatchObject([{ property: 'campaign', value: 'spring' }])
    expect(getFilterSchema).toHaveBeenCalledTimes(1)
  })

  it('leaves that event whole where the list fails, and asks all the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(view(board))
    await act(async () => answer.fail())
    await waitFor(() => expect(queryRPC).toHaveBeenCalledTimes(1))
    expect(onSpend()).toEqual([])
    expect(spendProperties.get('return')).toBeUndefined()
  })

  it('asks at once where the board has no filters, and not again once that is known', async () => {
    render(view([]))
    await waitFor(() => expect(queryRPC).toHaveBeenCalledTimes(1))
    await act(async () => answer.list(LISTED))
    expect(queryRPC).toHaveBeenCalledTimes(1)
  })
})

describe('dashboard filter overlap flag', () => {
  const tile = (id: string, spec: object, hideTitle = false) =>
    create(DashboardTileSchema, {
      id,
      displayName: id,
      header: { hideTitle },
      content: {
        case: 'insight',
        value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }], ...spec } },
      },
    })
  const equals = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })
  const tiles = [
    tile('own-filter', { filterGroups: [{ filters: [equals('$browser', 'Chrome')] }] }),
    tile('split', { breakdowns: [{ property: '$browser' }] }, true),
    tile('unrelated', { filterGroups: [{ filters: [equals('$os', 'iOS')] }] }),
  ]
  const safari = [createFilter('$browser', PropertySource.AUTO, FilterOperator.EQUALS, 'Safari')]
  const view = (globalFilters: typeof safari, mode: 'view' | 'edit' = 'view', shown = tiles) => (
    <Provider>
      <DashboardGrid
        tiles={shown}
        mode={mode}
        onPatchTile={() => {}}
        globalTimeRange={range}
        globalGranularity={Granularity.DAY}
        globalFilters={globalFilters}
      />
    </Provider>
  )
  const flags = () => screen.queryAllByRole('button', { name: 'Overlaps the dashboard filters' })

  beforeEach(() => {
    emptyQualifiers.clear()
    shareMeta.clear()
  })

  it.each(['view', 'edit'] as const)('flags tiles that filter or split by a dashboard property (%s mode)', mode => {
    const { rerender } = render(view(safari, mode))
    expect(flags()).toHaveLength(2)
    expect(emptyQualifiers.get('own-filter')).toBe('both')
    expect(emptyQualifiers.get('split')).toBe('dashboard')
    expect(emptyQualifiers.get('unrelated')).toBe('dashboard')

    rerender(view([], mode))
    expect(flags()).toHaveLength(0)
    for (const id of ['own-filter', 'split', 'unrelated']) expect(emptyQualifiers.get(id)).toBeUndefined()
  })

  it("names the tile's own condition and the split it shares with the dashboard", async () => {
    render(view(safari))
    const [ownFilter, split] = flags()
    fireEvent.focus(ownFilter)
    expect(await screen.findByText('$browser = Chrome')).toBeTruthy()
    fireEvent.focus(split)
    expect(await screen.findByText(/which the dashboard filters/)).toBeTruthy()
  })

  it('names a condition on whole visits as its chip does', async () => {
    const source = PropertySource.SESSION_ENTRY
    const began = tile('began', { filterGroups: [{ filters: [{ ...equals('$pathname', '/search'), source }] }] })
    render(view([createFilter('$pathname', source, FilterOperator.EQUALS, '/pricing')], 'view', [began]))
    fireEvent.focus(flags()[0])
    expect(await screen.findByText('Entry page = /search')).toBeTruthy()
  })

  it('marks a shared image as filtered while dashboard filters apply', () => {
    const { rerender } = render(view(safari))
    expect(shareMeta.get('chart-unrelated')).toMatch(/ · Filtered$/)
    rerender(view([]))
    expect(shareMeta.get('chart-unrelated')).not.toContain('Filtered')
  })
})
