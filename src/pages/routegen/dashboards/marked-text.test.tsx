import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Route } from 'wouter'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import {
  type Dashboard,
  DashboardSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { InsightType, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { showEverything } from '@/test/on-screen'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { copyOfDashboard, writeCopied } from './copied'
import { fetchDashboardsAtom } from './dashboard.atoms'

const { rpc, listLinks, query, getFilterSchema } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), get: vi.fn() },
  listLinks: vi.fn(),
  query: vi.fn(),
  getFilterSchema: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom(rpc),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
    insightSharesRPCAtom: atom({ list: listLinks }),
    insightsRPCAtom: atom({ query, getFilterSchema, getPropertyValues: async () => ({ values: [] }) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.ADMIN }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))

const Dashboards = (await import('./index.page')).default
const DashboardDetail = (await import('./[dashboardId]/index.page')).default
const NewDashboard = (await import('./new/index.page')).default

const NOW = new Date('2026-12-16T13:00:00Z')
const at = (daysAgo: number) => timestampFromDate(new Date(NOW.getTime() - daysAgo * 86_400_000))
const chart = (id: string, insightType: InsightType, viewMode: DashboardTileViewMode, more = {}) => ({
  id,
  displayName: `Tile ${id}`,
  description: 'What it counts',
  viewMode,
  position: { w: 36, h: 18 },
  content: { case: 'insight' as const, value: { spec: { insightType, events: [{ event: { kind: 'signup' } }] } } },
  ...more,
})
const growth = create(DashboardSchema, {
  id: 'd1',
  projectId: 'p1',
  displayName: 'Growth',
  description: 'What we watch',
  shareId: 's1',
  createTime: at(3),
  updateTime: at(1),
  tiles: [
    chart('kpi', InsightType.TRENDS, DashboardTileViewMode.KPI, {
      thresholds: [{ operator: 3, value: 5, tone: 1 }],
      visualization: { yAxisFormat: VisualizationOptions_YAxisFormat.DURATION_SECONDS },
    }),
    chart('line', InsightType.TRENDS, DashboardTileViewMode.LINE),
    chart('pie', InsightType.TRENDS, DashboardTileViewMode.PIE),
    {
      id: 'note',
      displayName: 'Tile note',
      description: '',
      position: { w: 24, h: 13 },
      content: { case: 'markdown', value: { body: 'Plain words' } },
    },
  ],
})
const empty = create(DashboardSchema, { id: 'd2', projectId: 'p1', updateTime: at(1) })

const open = async (url: string, dashboards: Dashboard[] = [growth, empty]) => {
  rpc.list.mockResolvedValue({ dashboards })
  rpc.get.mockImplementation(async ({ id }) => ({ dashboard: dashboards.find(each => each.id === id) }))
  window.history.replaceState(null, '', url)
  const store = createStore()
  await store.set(fetchDashboardsAtom)
  await act(async () => {
    render(
      <Provider store={store}>
        <TooltipProvider>
          <Route path="/dashboards">
            <Dashboards />
          </Route>
          <Route path="/dashboards/new">
            <NewDashboard />
          </Route>
          <Route path="/dashboards/:dashboardId">
            {({ dashboardId }) => dashboardId !== 'new' && <DashboardDetail />}
          </Route>
        </TooltipProvider>
      </Provider>,
    )
  })
}
const press = (name: string, index = 0) =>
  act(async () => fireEvent.click(screen.getAllByRole('button', { name: wide(name) })[index]))
const pick = (name: string) => act(async () => fireEvent.click(screen.getByRole('menuitem', { name: wide(name) })))
const select = (tile: string) => act(async () => fireEvent.mouseDown(screen.getByText(tile)))

beforeEach(() => {
  showEverything()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  speakTestLanguage()
  const events = ['signup', 'purchase', 'crawler_request'].map((name, index) => ({ name, count: BigInt(9 - index) }))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  listLinks.mockReset().mockResolvedValue({ insightShares: [] })
  query.mockReset().mockResolvedValue(
    create(QueryResponseSchema, {
      result: { case: 'trends', value: { series: [{ eventKind: 'signup', points: [{ time: at(1), value: 4 }] }] } },
    }),
  )
})

afterEach(() => vi.useRealTimers())

// The event a pie draws, whose name is a customer's: a drawing can't say it isn't to be translated.
const CHARTS = ['signup', 'signup: 4 (100.0%)']
const unmarked = () => unmarkedTexts().sort()

it('marks the text of the list', async () => {
  await open('/dashboards')
  await press('Dashboard menu')
  expect(unmarkedTexts()).toEqual([])
  await pick('Delete')
  expect(screen.getByText(wide('This cannot be undone.'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

it('marks the text of the links to charts, and of what they ask', async () => {
  listLinks.mockResolvedValue({
    insightShares: [
      create(InsightShareSchema, {
        id: 'l1',
        displayName: 'New sign-ups',
        insight: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }] } },
        dates: { case: 'rollingRange', value: RollingRange.LAST_30_DAYS },
        hasPassword: true,
        allowDateChanges: true,
        creatorDisplayName: 'Woof',
        createTime: at(1),
      }),
    ],
  })
  await open('/dashboards', [])
  expect(screen.getByText(wide('Shared charts'))).toBeTruthy()
  for (const item of ['Change password', 'Remove password', 'Delete link']) {
    await press('Link menu')
    expect(unmarkedTexts()).toEqual([])
    await pick(item)
    expect(unmarkedTexts()).toEqual([])
    await press('Cancel')
  }
})

it('marks the text of a pasted dashboard, and of what to use for its names', async () => {
  const tiles = ['sign_up', 'order_paid'].map(kind =>
    chart(kind, InsightType.TRENDS, DashboardTileViewMode.LINE, {
      content: {
        case: 'insight',
        value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind } }] } },
      },
    }),
  )
  const text = writeCopied({ dashboard: copyOfDashboard(create(DashboardSchema, { displayName: 'Sales', tiles })) })
  await open('/dashboards')
  fireEvent.paste(document.body, { clipboardData: { getData: () => text } })
  expect(await screen.findByText(wide('In this project'))).toBeTruthy()
  // Named by the button that goes back to it.
  expect(unmarkedTexts()).toEqual(['sign_up'])
})

it('marks the text of an empty list, and of a list that fails', async () => {
  await open('/dashboards', [])
  expect(screen.getByText(wide('No dashboards yet'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
  cleanup()

  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc.list.mockRejectedValue(new Error('no'))
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Dashboards />
      </Provider>,
    )
  })
  expect(screen.getByText(wide('Failed to load dashboards'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

it('marks the text of a dashboard, its menus and its sharing', async () => {
  await open('/dashboards/d1')
  expect(unmarked()).toEqual(CHARTS)
  for (const button of ['Public', 'More actions', 'Tile menu']) {
    await press(button)
    expect(unmarked()).toEqual(CHARTS)
    await press(button)
  }
})

it('marks the text of a dashboard that is gone', async () => {
  await open('/dashboards/gone')
  expect(screen.getByText(wide('Dashboard not found'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

it('marks the text of editing', async () => {
  await open('/dashboards/d1')
  await press('Edit')
  await press('Keyboard shortcuts')
  const keys = ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+S', 'Ctrl+K', 'Ctrl+D', 'Ctrl+C', 'Ctrl+V', 'E']
  expect(unmarked()).toEqual([...CHARTS, ...keys].sort())
  await press('Keyboard shortcuts')

  fireEvent.click(screen.getByText(wide('default range')))
  expect(unmarked()).toEqual(CHARTS)
  fireEvent.click(screen.getByText(wide('default range')))

  await press('Tile menu')
  await pick('Copy to dashboard')
  expect(screen.getByText(wide('Untitled dashboard'))).toBeTruthy()
  expect(unmarked()).toEqual(CHARTS)
})

it.each([
  // The letter of its event.
  ['kpi', ['A']],
  ['line', ['A']],
  ['pie', ['A']],
  ['note', ['Plain words']],
])('marks the text of the settings of a %s tile', async (tile, settings) => {
  await open('/dashboards/d1')
  await press('Edit')
  await select(`Tile ${tile}`)
  expect(screen.getByText(wide('Accent color'))).toBeTruthy()
  expect(unmarked()).toEqual([...CHARTS, ...settings].sort())
})

it('marks the text of the number format, and of leaving an edit', async () => {
  await open('/dashboards/d1')
  await press('Edit')
  await select('Tile kpi')
  fireEvent.click(screen.getByText(wide('format')))
  await press('Percent')
  // The tile's own name, in the last change.
  const shown = [...CHARTS, 'A', 'Tile kpi'].sort()
  expect(unmarked()).toEqual(shown)
  await press('Discard')
  // The test language counts as Japanese does, which has no form for one.
  expect(screen.getByText(wide('Discard 1 changes?'))).toBeTruthy()
  expect(unmarked()).toEqual(shown)

  cleanup()
  await open('/dashboards/d1')
  expect(screen.getByText(wide('Unsaved edits'))).toBeTruthy()
  expect(unmarked()).toEqual(CHARTS)
})

it('marks the text of a new dashboard, and names what it starts from as the picker does', async () => {
  await open('/dashboards/new')
  expect(unmarkedTexts()).toEqual([])
  await act(async () => fireEvent.click(screen.getByText(wide('AI crawlers'))))
  const names = [...document.querySelectorAll('[contenteditable]')].map(field => field.textContent)
  expect(names).toEqual(expect.arrayContaining(['AI crawlers', 'Crawler requests', 'Top crawlers'].map(wide)))
})
