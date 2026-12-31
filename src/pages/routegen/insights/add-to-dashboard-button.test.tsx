import { create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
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
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  RetentionJoin,
  RetentionMeasure,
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
// Its code loads on demand, so it can be there before a test ends, and drawing it takes a browser.
vi.mock('./charts/treemap-chart', () => ({ default: () => null }))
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
const amount = {
  ...row('purchase'),
  hidden: false,
  aggregation: AggregationType.SUM,
  aggregationProperty: 'amount',
  retentionMeasure: RetentionMeasure.PER_PERSON,
}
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
    'sum in retention',
    RETENTION,
    DashboardTileViewMode.TABLE,
    param('ef', [signup, amount]),
    {
      retentionMeasure: RetentionMeasure.PER_PERSON,
      events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' }, aggregationProperty: 'amount' }],
    },
  ],
  [
    'count of who came back then or later',
    RETENTION,
    DashboardTileViewMode.TABLE,
    param('rt', { onOrAfter: true }),
    { retentionMeasure: RetentionMeasure.CAME_BACK_ON_OR_AFTER, events: [{ event: { kind: 'signup' } }] },
  ],
  [
    'count of who came back in ranges of 24-hour days',
    RETENTION,
    DashboardTileViewMode.TABLE,
    param('rt', { rollingDays: true, dayRanges: [[1, 3]] }),
    { retentionRollingDays: true, retentionDayRanges: [{ firstDay: 1, lastDay: 3 }] },
  ],
  [
    'sum per person who did it',
    RETENTION,
    DashboardTileViewMode.TABLE,
    param('ef', [signup, { ...amount, retentionMeasure: RetentionMeasure.PER_CONVERTED_PERSON }]),
    { retentionMeasure: RetentionMeasure.PER_CONVERTED_PERSON },
  ],
  [
    'return on ad spend',
    RETENTION,
    DashboardTileViewMode.TABLE,
    [
      param('ef', [signup, { ...amount, retentionMeasure: RetentionMeasure.RETURN_ON_SPEND }]),
      param('bd', ['$utmCampaign']),
      param('rt', {
        join: RetentionJoin.FIRST_EVER,
        spend: { kind: 'ad_spend', filters: [filter('source')], aggregationProperty: 'amount' },
        spendProperties: { $utmCampaign: 'campaign_name' },
      }),
    ].join('&'),
    {
      retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
      retentionJoin: RetentionJoin.FIRST_EVER,
      retentionSpend: {
        event: { kind: 'ad_spend', filters: [{ property: 'source' }] },
        amountProperty: 'amount',
        breakdownProperties: ['campaign_name'],
      },
    },
  ],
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
  // The first of a name counts, so a chart can bring events of its own.
  await open(`${settings}&it=${type}&${param('ef', [signup])}&${param('pf', [filter('team')])}&bots=1&cookieless=1`)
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

it('draws the analysis picked for a trend, and sends it with the tile', async () => {
  const points = [2, 3].map(days => ({
    time: timestampFromDate(new Date(Date.now() - days * 86_400_000)),
    value: 70,
  }))
  const trends = { series: [{ eventKind: 'signup', points }] }
  rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: trends } }))
  await open(param('ef', [signup]))
  fireEvent.click(screen.getByRole('button', { name: /^view/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Table' }))
  const cells = () => screen.queryAllByRole('cell').map(cell => cell.textContent)
  await waitFor(() => expect(cells()).toContain('70'))
  fireEvent.click(screen.getByRole('button', { name: /^analysis/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Running total' }))
  expect(cells()).toContain('140')
  expect(screen.getByText('Running total', { selector: 'p span' })).toBeTruthy()
  expect((await addToGrowth()).visualization).toMatchObject({ runningTotal: true })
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

it("is off while the page shows how long a funnel's steps take, which no dashboard can", async () => {
  await open(`it=${FUNNEL}&${param('ef', [signup, amount])}`)
  await pickView('Time to convert')
  expect(button()?.disabled).toBe(true)
  expect(button()?.title).toBe("A dashboard can't show this view yet. Switch it back to Conversion first.")
})

it('saves the default Any event chart', async () => {
  await open('')
  expect(await addToGrowth()).toMatchObject({
    displayName: 'Trends · Any event',
    content: { value: { spec: { insightType: TRENDS, events: [{ event: { kind: '' }, combineKinds: true }] } } },
  })
})

it('is not there for a funnel without an event', async () => {
  await open(`it=${FUNNEL}`)
  expect(button()).toBeNull()
})

it.each([
  ['its second event', [signup, { ...amount, kind: '' }]],
  ['the property to add up', [signup, { ...amount, aggregationProperty: '' }]],
])('is not there for a retention that adds up without %s', async (_, events) => {
  await open(`it=${RETENTION}&${param('ef', events)}`)
  expect(button()).toBeNull()
})

it('is not there for a viewer', async () => {
  await open(param('ef', [row('signup')]), OrgRole.VIEWER)
  expect(button()).toBeNull()
})

const answerDays = (value: number | ((back: number) => number), days: number[]) => {
  const points = days.map(back => ({
    time: timestampFromDate(new Date(Date.now() - back * 86_400_000)),
    value: typeof value === 'number' ? value : value(back),
  }))
  rpc.query.mockResolvedValue(
    create(QueryResponseSchema, { result: { case: 'trends', value: { series: [{ eventKind: 'signup', points }] } } }),
  )
}
const pickView = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^view/ }))
  fireEvent.click(await screen.findByRole('button', { name }))
}
const openMenu = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^analysis/ }))
  await screen.findByRole('button', { name: 'Running total' })
}
const legend = () => document.querySelector('p.tabular-nums')?.textContent
const tableCells = () => screen.queryAllByRole('cell').map(cell => cell.textContent)

it('the page draws an average, and its legend keeps the total', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await pickView('Table')
  await waitFor(() => expect(tableCells()).toContain('70'))
  expect(legend()).toBe('140')
  await openMenu()
  fireEvent.click(screen.getByRole('button', { name: '7-day average' }))
  expect(tableCells()).toContain('20.00')
  expect(tableCells()).not.toContain('70.00')
  expect(legend()).toBe('140')
})

it('the page keeps every option picked', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await pickView('Bar (stacked)')
  await openMenu()
  fireEvent.click(screen.getByRole('button', { name: 'Add target line' }))
  expect(screen.getByRole('button', { name: /^analysis/ }).textContent).toBe('analysisTarget lines')
  fireEvent.click(screen.getByRole('button', { name: '7-day average' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Percent stack' }))
  expect(screen.getByRole('button', { name: /^analysis/ }).textContent).toBe('analysis3 on')
  expect((await addToGrowth()).visualization).toMatchObject({
    rollingWindow: 7,
    percentStack: true,
    goalLines: [{ value: 0 }],
  })
})

const lastDays = (count: number) => Array.from({ length: count }, (_, i) => count - i)
const trendBox = () => screen.getByRole('checkbox', { name: 'Trend line' })
const analysisChip = () => screen.getByRole('button', { name: /^analysis/ }).textContent
const pickGranularity = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^granularity/ }))
  fireEvent.click(await screen.findByRole('button', { name }))
}

it('the page draws a trend line, and sends it with the tile', async () => {
  answerDays(70, lastDays(20))
  await open(param('ef', [signup]))
  await waitFor(() => expect(legend()).toBe('1.4K'))
  await openMenu()
  fireEvent.click(trendBox())
  expect(screen.getByText('no clear trend')).toBeTruthy()
  expect(analysisChip()).toBe('analysisTrend line')
  expect((await addToGrowth()).visualization).toMatchObject({ trendLine: true })
})

it('the page takes the trend of the days themselves, and none of too few months', async () => {
  // Climbs by five a day, with ups and downs that an average flattens.
  answerDays(back => 200 - 5 * back + [6, -9, 4, -2, 8][back % 5], lastDays(29))
  await open(param('ef', [signup]))
  await waitFor(() => expect(legend()).toBe('3.7K'))
  await openMenu()
  fireEvent.click(trendBox())
  const growth = screen.getByText(/^\+[\d.]+% a week$/).textContent
  fireEvent.click(screen.getByRole('button', { name: '7-day average' }))
  expect(screen.getByText(/ a week$/).textContent).toBe(growth)
  fireEvent.click(screen.getByRole('button', { name: 'None' }))

  answerDays(70, [3, 2])
  await pickGranularity('Month')
  await waitFor(() => expect(analysisChip()).toBe('analysisNone'))
  expect(screen.queryByText(/ a (week|month)$|^no clear trend$/)).toBeNull()
  await openMenu()
  expect(trendBox().getAttribute('aria-checked')).toBe('false')
  expect(screen.getByText('Needs 3 whole months')).toBeTruthy()
})

it('the page says how many whole days a trend line needs', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await waitFor(() => expect(legend()).toBe('140'))
  await openMenu()
  expect(screen.getByText('Needs 14 whole days')).toBeTruthy()
  fireEvent.click(trendBox())
  expect(analysisChip()).toBe('analysisNone')
})

it("the page doesn't take the weeks still up for days", async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await pickGranularity('Week')
  await openMenu()
  await screen.findByText('Needs 4 whole weeks')

  // How many days there are isn't known before their answer, so nothing speaks against a line.
  rpc.query.mockReturnValue(new Promise(() => {}))
  await pickGranularity('Day')
  await openMenu()
  await waitFor(() => expect(trendBox().hasAttribute('data-disabled')).toBe(false))
  expect(screen.queryByText(/^Needs /)).toBeNull()
})

it('a pie has no analysis menu, and a line offers no percent stack', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await openMenu()
  expect(screen.queryByRole('checkbox', { name: 'Percent stack' })).toBeNull()
  await pickView('Bar (stacked)')
  await openMenu()
  expect(screen.getByRole('checkbox', { name: 'Percent stack' })).toBeTruthy()
  await pickView('Pie')
  expect(screen.queryByRole('button', { name: /^analysis/ })).toBeNull()
})

it('says of a treemap that no dashboard has one, and that it has no earlier period to compare', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await pickView('Treemap')
  expect(button()?.disabled).toBe(true)
  expect(button()?.title).toBe("Dashboards can't show this view yet")
  expect(screen.queryByRole('button', { name: /^analysis/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^compare/ }))
  expect(await screen.findByText('Needs a line or area chart')).toBeTruthy()

  await pickView('Line')
  expect(button()?.disabled).toBe(false)
})

it('the page names windows by the granularity on screen', async () => {
  answerDays(70, [3, 2])
  await open(`${param('ef', [signup])}&gr=${Granularity.WEEK}`)
  await openMenu()
  expect(screen.getByRole('button', { name: '4-week average' })).toBeTruthy()
})

it("a funnel's tile carries no analysis", async () => {
  await open(`it=${FUNNEL}&${param('ef', [signup])}`)
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  expect((await addToGrowth()).visualization).toBeUndefined()
})

it('no analysis menu on a retention chart', async () => {
  await open(`it=${RETENTION}&${param('ef', [signup])}`)
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: /^analysis/ })).toBeNull()
})

it('the chip names the one option on, and leaves out what its view cannot draw', async () => {
  answerDays(70, [3, 2])
  await open(param('ef', [signup]))
  await pickView('Bar (stacked)')
  await openMenu()
  const chip = () => screen.getByRole('button', { name: /^analysis/ }).textContent
  fireEvent.click(screen.getByRole('checkbox', { name: 'Percent stack' }))
  expect(chip()).toBe('analysisPercent stack')
  await pickView('Line')
  expect(chip()).toBe('analysisNone')
})

it('counts the empty days before the first value, beside an average too', async () => {
  const points = [3, 2].map(back => ({ time: timestampFromDate(new Date(Date.now() - back * 86_400_000)), value: 70 }))
  const both = [0, 1].map(eventIndex => ({ eventKind: 'signup', eventIndex, points }))
  rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series: both } } }))
  await open(param('ef', [signup, { ...signup, aggregation: AggregationType.AVG, aggregationProperty: 'amount' }]))
  await pickView('Table')
  await waitFor(() => expect(tableCells()).toContain('70'))
  await openMenu()
  fireEvent.click(screen.getByRole('button', { name: '7-day average' }))
  expect(tableCells()).toContain('23.33')
})
