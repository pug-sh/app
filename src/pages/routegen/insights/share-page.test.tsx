import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { CreateRequestSchema, InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  QueryResponseSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { validator } from '@/network/validator'
import { clickFound } from '@/test/click-found'
import { COUNTRIES as NESTED } from '@/test/nested-answers'
import { READ_BY_AI, READ_BY_AI_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { timed } from '@/test/step-timing'
import { byTry } from '@/test/tries'

const { rpc, org } = vi.hoisted(() => ({
  rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn(), create: vi.fn() },
  org: { role: 0 },
}))
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/components/activity-heatmap-map', async () => ({ default: (await import('@/test/heatmap')).Heatmap }))
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  captureElementToImage: async () => ({}),
  composeShareCard: async () => new Blob(),
  loadBrandLogo: async () => null,
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    insightsRPCAtom: atom(rpc),
    dashboardsRPCAtom: atom(rpc),
    insightSharesRPCAtom: atom(rpc),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/data/workspace.atoms')>()),
    activeOrgAtom: atom(() => ({ id: 'o1', ...org })),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const rowOf = (kind: string) => param('ef', [{ kind, filters: [], aggregation: AggregationType.TOTAL }])
const SIGNUP = rowOf('signup')
const points = [2, 3].map(back => ({ time: timestampFromDate(new Date(Date.now() - back * 86_400_000)), value: 70 }))
const TREND: MessageInitShape<typeof QueryResponseSchema> = {
  result: { case: 'trends', value: { series: [{ eventKind: 'signup', points }] } },
}
const COUNTRIES: MessageInitShape<typeof QueryResponseSchema> = {
  result: { case: 'topK', value: { rows: [{ dimensionValue: 'IN', value: 5 }] } },
}
const SUNBURST = `${param('bd', ['$country', '$city'])}&nb=1`
const PARTS: MessageInitShape<typeof QueryResponseSchema> = {
  result: { case: 'trends', value: { nestedTotals: NESTED } },
}

beforeEach(() => {
  vi.resetAllMocks()
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [READ_BY_AI] }))
  rpc.getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  rpc.list.mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockResolvedValue({ tiles: [] })
  rpc.create.mockResolvedValue({ insightShare: create(InsightShareSchema, { id: 'l1', shareId: 'share-l1' }) })
})

const open = async (search: string, answer: typeof TREND, role = OrgRole.MEMBER) => {
  org.role = role
  rpc.query.mockResolvedValue(create(QueryResponseSchema, answer))
  window.history.replaceState(null, '', `/insights?${search}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const press = async (name: string | RegExp) => {
  const found = await screen.findByRole('button', { name })
  await act(async () => fireEvent.click(found))
}
const linked = async () => {
  await press('Share')
  await press('Copy link')
  return rpc.create.mock.lastCall?.[0]
}

it.each([
  ['a trend', `${SIGNUP}&${param('bd', ['$os'])}`, TREND, { events: [{}] }],
  ['a map', `${SIGNUP}&it=${InsightType.MAP}`, COUNTRIES, { map: {} }],
  ['a saved event of what only bots do', rowOf(READ_BY_AI_KIND), TREND, { includeBots: true }],
  ['a sunburst of events', `${SIGNUP}&${SUNBURST}`, PARTS, { events: [{}], nestBreakdowns: true }],
  [
    'a sunburst of visits',
    `it=${InsightType.SESSION_STATS}&${SUNBURST}`,
    PARTS,
    { session: { metric: SessionMetric.SESSIONS }, nestBreakdowns: true },
  ],
])('links to %s as "Add to dashboard" would add it', async (_, search, answer, asked) => {
  await open(search, answer)
  const request = await linked()
  // The app holds back what breaks a rule of its client.
  expect(validator.validate(CreateRequestSchema, create(CreateRequestSchema, request)).kind).toBe('valid')
  const { insight, viewMode, visualization } = request
  fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape' })
  await press('Add to dashboard')
  await clickFound(screen.findByRole('option', { name: 'Growth' }))
  const [tile] = rpc.addTiles.mock.lastCall?.[0].tiles ?? []
  expect(tile.content.value.spec).toMatchObject(asked)
  expect({ insight, viewMode, visualization }).toEqual({
    insight: { spec: tile.content.value.spec },
    viewMode: tile.viewMode,
    visualization: tile.visualization,
  })
})

it('links to the bars and the dates on the page, under the title of its chart', async () => {
  await open(`${SIGNUP}&gr=${Granularity.WEEK}`, TREND)
  expect(await linked()).toMatchObject({
    displayName: 'Trends · signup',
    granularity: Granularity.WEEK,
    dates: { case: 'rollingRange', value: RollingRange.LAST_7_DAYS },
  })
})

it('has what counts once in the title of a funnel by a property', async () => {
  const steps = ['level_started', 'level_completed'].map(kind => ({ kind, filters: [] }))
  const value = byTry({ level_started: 780, level_completed: 203 }, [
    [780, 0],
    [203, 0],
  ])
  await open(`${param('ef', steps)}&it=${InsightType.FUNNEL}&fp=attempt_id`, { result: { case: 'funnel', value } })
  expect(await linked()).toMatchObject({
    displayName: 'Funnel · level_started, level_completed · once per attempt_id',
    insight: { spec: { sameProperties: ['attempt_id'] } },
  })
})

it('offers no link of the time that a funnel takes, which no link can show', async () => {
  const steps = param('ef', [
    { kind: 'visit', filters: [] },
    { kind: 'signup', filters: [] },
  ])
  await open(`${steps}&it=${InsightType.FUNNEL}`, {
    result: {
      case: 'funnel',
      value: {
        series: [
          {
            steps: [
              { eventKind: 'visit', total: 9 },
              { eventKind: 'signup', total: 3, timing: timed([2, 4, 9]) },
            ],
          },
        ],
      },
    },
  })
  await press('view Conversion')
  await press('Time to convert')
  await press('Share')
  expect(screen.getByText("A link can't show this view yet. Switch it back to Conversion first.")).toBeTruthy()
  expect(button('Copy link')).toBeNull()
})

it('offers a viewer only the picture', async () => {
  await open(SIGNUP, TREND, OrgRole.VIEWER)
  await press('Share')
  expect(await screen.findByRole('button', { name: 'Download PNG' })).toBeTruthy()
  expect([button('Link'), button('Copy link')]).toEqual([null, null])
})

it('has nothing to share of a map for a viewer', async () => {
  await open(`${SIGNUP}&it=${InsightType.MAP}`, COUNTRIES, OrgRole.VIEWER)
  expect(await screen.findByRole('button', { name: 'IN' })).toBeTruthy()
  expect(button('Share')).toBeNull()
})

it('offers a link to a map, and no picture', async () => {
  await open(`${SIGNUP}&it=${InsightType.MAP}`, COUNTRIES)
  await press('Share')
  expect(button('Copy link')).toBeTruthy()
  expect([button('Picture'), button('Download PNG')]).toEqual([null, null])
})
