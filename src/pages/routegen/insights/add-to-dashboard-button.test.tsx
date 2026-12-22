import { create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  TopKQuery_Dimension,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { DEFAULT_TOP_K } from './top-k'

const { rpc, org } = vi.hoisted(() => ({
  rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn() },
  org: { role: 0 },
}))
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom(() => ({ id: 'o1', ...org })),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const row = (kind: string) => ({ kind, filters: [], aggregation: AggregationType.TOTAL, hidden: true })
const open = async (search: string, role = OrgRole.MEMBER) => {
  org.role = role
  window.history.replaceState(null, '', `/insights?${search}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const button = () => screen.queryByRole('button', { name: 'Add to dashboard' }) as HTMLButtonElement | null

beforeEach(() => {
  rpc.query.mockReset().mockResolvedValue(create(QueryResponseSchema, {}))
  rpc.getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
})

// The page draws its formulas itself, so the query it sends has none of them.
it('sends the chart with its formulas, the events they hide and the view on screen', async () => {
  const events = [row('signup'), row('page_view')]
  await open(`${param('ef', events)}&${param('fm', [{ expression: 'A / B', name: 'Rate' }])}`)
  fireEvent.click(screen.getByRole('button', { name: /^view/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Area' }))
  fireEvent.click(button() as HTMLElement)
  const popup = await screen.findByRole('dialog', { name: 'Add to dashboard' })
  expect(popup.hasAttribute('data-pug-no-capture')).toBe(true)
  await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))

  const [tile] = rpc.addTiles.mock.calls[0]?.[0].tiles ?? []
  expect(tile).toMatchObject({
    displayName: 'Trends · signup, page_view',
    viewMode: DashboardTileViewMode.AREA,
    content: {
      value: {
        spec: {
          events: [{ hidden: true }, { hidden: true }],
          formulas: [{ expression: 'A / B', name: 'Rate' }],
        },
      },
    },
  })
  expect(tile.position).toBeUndefined()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

const addToGrowth = async () => {
  fireEvent.click(button() as HTMLElement)
  await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
  return rpc.addTiles.mock.calls[0]?.[0].tiles[0]
}
const filter = (property: string) => createFilter(property, PropertySource.CUSTOM, FilterOperator.EQUALS, ['x'])
const signup = { ...row('signup'), hidden: false, filters: [filter('plan')] }
const { TRENDS, FUNNEL, RETENTION, TOP_K, MAP, USER_FLOW } = InsightType

// A field sent as false, 0 or '' asks for the same as one left out.
const asked = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
  JSON.parse(
    JSON.stringify(
      toJson(InsightQuerySpecSchema, create(InsightQuerySpecSchema, spec)),
      (_, value) => value || undefined,
    ),
  )

// The page's own query is the measure: whatever it asked for, the tile has to ask for too.
it.each([
  ['trend', TRENDS, DashboardTileViewMode.LINE, param('bd', ['$os']), { breakdowns: [{ property: '$os' }] }],
  ['funnel', FUNNEL, DashboardTileViewMode.BAR_GROUPED, param('bd', ['$os']), { breakdowns: [{ property: '$os' }] }],
  ['retention', RETENTION, DashboardTileViewMode.TABLE, '', { events: [{ event: { kind: 'signup' } }] }],
  [
    'ranking',
    TOP_K,
    DashboardTileViewMode.TABLE,
    param('tk', { ...DEFAULT_TOP_K, dimension: TopKQuery_Dimension.PROPERTY, property: 'plan', limit: 20 }),
    { topK: { property: 'plan', limit: 20, scope: { kind: 'signup' } } },
  ],
  [
    'map',
    MAP,
    DashboardTileViewMode.MAP,
    param('mp', { metric: AggregationType.UNIQUE_USERS, metricProperty: '' }),
    { map: { metric: AggregationType.UNIQUE_USERS, scope: { kind: 'signup' } } },
  ],
  [
    'user flow',
    USER_FLOW,
    DashboardTileViewMode.SANKEY,
    param('uf', {
      nodeKind: UserFlowQuery_NodeKind.PROPERTY,
      nodeProperty: 'screen',
      groupBy: UserFlowQuery_GroupBy.SESSION,
      scope: { kind: 'page_view', filters: [] },
    }),
    { userFlow: { nodeProperty: 'screen', scope: { kind: 'page_view' } } },
  ],
])('sends a %s as the page asked for it', async (_, type, viewMode, settings, expected) => {
  await open(`it=${type}&${param('ef', [signup])}&${param('pf', [filter('team')])}&bots=1&cookieless=1&${settings}`)
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  const tile = await addToGrowth()
  const { spec } = tile.content.value
  expect(spec).toMatchObject({
    insightType: type,
    filterGroups: [{ filters: [{ property: 'team' }] }],
    includeBots: true,
    includeCookieless: true,
    ...expected,
  })
  expect(tile.viewMode).toBe(viewMode)
  expect(asked(spec)).toEqual(asked(rpc.query.mock.calls.at(-1)?.[0].spec))
})

it("cuts a long title to the limit, and names the dashboard's range when the chart shows another", async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  await open(
    `${param('ef', [{ ...signup, kind: 'k'.repeat(200) }])}&tf=${Date.UTC(2026, 0, 1)}&tt=${Date.UTC(2026, 0, 10)}`,
  )
  expect([...(await addToGrowth()).displayName]).toHaveLength(150)
  await waitFor(() => expect(success).toHaveBeenCalled())
  expect(success.mock.calls[0]?.[1]?.description).toMatch(/^It shows the last \d+ days there/)
})

it('waits for a formula that reads no row to be fixed', async () => {
  await open(`${param('ef', [row('signup')])}&${param('fm', [{ expression: 'A / B', name: '' }])}`)
  expect(button()?.disabled).toBe(true)
  expect(button()?.title).toMatch(/^Fix the formula first\. ./)
})

// As a tile this chart would be within the limits, its filters split into two groups, but the page draws none of it.
it('waits for a chart over a limit to be fixed', async () => {
  const filters = Array.from({ length: 51 }, (_, i) => filter(`p${i}`))
  await open(`${param('ef', [signup])}&${param('pf', filters)}`)
  expect(button()?.disabled).toBe(true)
  expect(button()?.title).toBe('Fix the query first. A chart can have at most 50 filters.')
})

it('is not there before an event is picked', async () => {
  await open('')
  expect(button()).toBeNull()
})

it('is not there for a viewer', async () => {
  await open(param('ef', [row('signup')]), OrgRole.VIEWER)
  expect(button()).toBeNull()
})
