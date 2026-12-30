import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  DashboardSchema,
  DashboardsServiceAddTilesRequestSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
  SessionMetric,
  type TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import { COUNTRIES } from '@/test/nested-answers'

const { rpc, downloadBlob } = vi.hoisted(() => ({
  rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn() },
  downloadBlob: vi.fn(),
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
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))

const Insights = (await import('./index.page')).default

const { UNIQUE_USERS, SUM } = AggregationType
const { SESSIONS, BOUNCE_RATE } = SessionMetric
const { SUNBURST } = DashboardTileViewMode
const trends = (value: MessageInitShape<typeof TrendsResultSchema>) =>
  create(QueryResponseSchema, { result: { case: 'trends', value } })
const time = (day: number) => timestampFromDate(new Date(Date.UTC(2026, 0, day)))
const LINES = trends({
  series: [
    {
      eventKind: 'purchase',
      breakdown: { country: 'Italy' },
      points: [6, 7].map(day => ({ time: time(day), value: 4 })),
    },
  ],
})

const open = async (params: Record<string, string>) => {
  const range = { tf: String(Date.UTC(2026, 0, 6)), tt: String(Date.UTC(2026, 0, 11) - 1) }
  window.history.replaceState(null, '', `/insights?${new URLSearchParams({ ...range, ...params })}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const ONLY_PRO = {
  kind: 'single',
  property: 'plan',
  source: PropertySource.CUSTOM,
  operator: FilterOperator.EQUALS,
  value: 'pro',
}
const row = (more: object = {}) => ({ kind: 'purchase', filters: [], ...more })
const asked = (rows: object[], breakdowns: string[] = ['country', 'city'], formulas: object[] = []) => ({
  it: String(InsightType.TRENDS),
  ef: JSON.stringify(rows),
  bd: JSON.stringify(breakdowns),
  fm: JSON.stringify(formulas),
})

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const lastSpec = () => requests().at(-1)?.spec
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const pick = async (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}
// The form's crosses, which hold an icon alone: the event's, and then each breakdown's.
const remove = (at: number) =>
  act(async () => void fireEvent.click(document.querySelectorAll('button:has(.lucide-x)')[at]))
const add = async (what: string, option: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: what }))
  await act(async () => void fireEvent.click(await screen.findByRole('option', { name: option })))
}
const isOff = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
const openSunburst = async () => {
  await open(asked([row()]))
  await waitFor(() => expect(requests()).toHaveLength(1))
  await pick('view Line', 'Sunburst')
}

beforeEach(() => {
  rpc.getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'purchase' }],
      customPropertyKeys: [
        { name: 'amount', valueType: PropertyValueType.FLOAT },
        { name: 'city', valueType: PropertyValueType.STRING },
      ],
    }),
  )
  rpc.query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) =>
      spec?.nestBreakdowns ? trends({ nestedTotals: COUNTRIES }) : LINES,
    )
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  // It draws in pixels, once its box has some.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})

describe('Sunburst', () => {
  it('is a view of Trends that asks for nested totals, and for lines again after it', async () => {
    await openSunburst()
    await waitFor(() => expect(lastSpec()?.nestBreakdowns).toBe(true))
    expect(new URLSearchParams(window.location.search).get('nb')).toBe('1')
    expect(lastSpec()).toMatchObject({
      breakdowns: [{ property: 'country' }, { property: 'city' }],
      breakdownLimit: 25,
    })
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
    expect(await screen.findByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()
    // Lines, periods and notes have no place in it.
    for (const name of [/^analysis/, /^notes/]) expect(button(name), String(name)).toBeNull()

    await pick('view Sunburst', 'Line')
    await waitFor(() => expect(lastSpec()?.nestBreakdowns).toBe(false))
    expect(new URLSearchParams(window.location.search).get('nb')).toBeNull()
    expect(button('Show the parts of Italy')).toBeNull()
  })

  it("waits for its own answer, and doesn't call the last one's lines too old", async () => {
    let answer = (_: unknown) => {}
    await open(asked([row()]))
    await waitFor(() => expect(requests()).toHaveLength(1))
    rpc.query.mockImplementation(() => new Promise(resolve => void (answer = resolve)))
    const said = () =>
      ["This server doesn't support this kind of chart yet", 'No events recorded in this period'].filter(text =>
        screen.queryByText(text),
      )
    await pick('view Line', 'Sunburst')
    expect(said()).toEqual([])
    await waitFor(() => expect(requests()).toHaveLength(2))
    expect(said()).toEqual([])
    await act(async () => answer(trends({ nestedTotals: COUNTRIES })))
    expect(screen.getByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()
  })

  it.each([
    ['one breakdown', asked([row()], ['country']), 'Needs one event and two or more breakdowns'],
    ['two events', asked([row(), row({ kind: 'sign_up' })]), 'Needs one event and two or more breakdowns'],
    ['people', asked([row({ aggregation: UNIQUE_USERS })]), 'Needs total events or a sum'],
    ['a formula', asked([row()], undefined, [{ expression: 'A * 2', name: '' }]), "Doesn't go with a formula"],
    ['a line for each kind', asked([row({ kind: '', perKind: true })]), 'Needs one event and two or more breakdowns'],
  ])('is off for %s, which it says', async (_, params, reason) => {
    await open(params)
    await waitFor(() => expect(requests()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect([isOff('Sunburst'), isOff('Area')]).toEqual([true, false])
    fireEvent.focus(screen.getByRole('button', { name: 'Sunburst' }))
    expect(await screen.findByText(reason, { ignore: '[hidden]' })).toBeTruthy()
  })

  it.each([
    ['an event', { kind: 'purchase' }, { event: { kind: 'purchase' } }],
    ['any event', { kind: '' }, { event: { kind: '' }, combineKinds: true }],
    [
      'filters alone',
      { kind: '', filters: [ONLY_PRO] },
      { event: { filters: [{ value: 'pro' }] }, combineKinds: true },
    ],
  ])('is back after a look at a funnel, for %s', async (_, more, event) => {
    await open(asked([row(more)]))
    await pick('view Line', 'Sunburst')
    await waitFor(() => expect(lastSpec()?.nestBreakdowns).toBe(true))
    await pick('insight Trends', 'Funnel')
    expect(new URLSearchParams(window.location.search).get('nb')).toBeNull()
    rpc.query.mockClear()

    await pick('insight Funnel', 'Trends')
    await waitFor(() => expect(lastSpec()).toMatchObject({ events: [event], nestBreakdowns: true }))
    expect(lastSpec()?.events).toHaveLength(1)
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
    expect(await screen.findByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()
  })

  it('asks nothing while its only event is gone, and is back with the next', async () => {
    await openSunburst()
    await screen.findByRole('button', { name: 'Show the parts of Italy' })
    rpc.query.mockClear()
    await remove(0)
    expect(screen.getByText('Pick an event above to start')).toBeTruthy()

    await add('Event', /purchase/)
    await waitFor(() => expect(lastSpec()).toMatchObject({ events: [{}], nestBreakdowns: true }))
    expect(requests().every(({ spec }) => spec?.events.length === 1)).toBe(true)
    expect(await screen.findByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()
  })

  it('is a line while it lacks a breakdown, and back with it', async () => {
    await openSunburst()
    await screen.findByRole('button', { name: 'Show the parts of Italy' })
    await remove(2)
    await waitFor(() =>
      expect(lastSpec()).toMatchObject({ breakdowns: [{ property: 'country' }], nestBreakdowns: false }),
    )
    expect(button('view Line')).toBeTruthy()

    await add('Breakdown', /city/)
    await waitFor(() =>
      expect(lastSpec()).toMatchObject({ breakdowns: [{}, { property: 'city' }], nestBreakdowns: true }),
    )
    expect(button('view Sunburst')).toBeTruthy()
  })

  it('splits every kind of event at once', async () => {
    await open(asked([row({ kind: '' })]))
    await pick('view Line', 'Sunburst')
    await waitFor(() => expect(lastSpec()).toMatchObject({ nestBreakdowns: true, events: [{ combineKinds: true }] }))
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
  })

  it('adds up a property', async () => {
    await open(asked([row({ aggregation: SUM, aggregationProperty: 'amount' })]))
    await waitFor(() => expect(requests()).toHaveLength(1))
    await pick('view Line', 'Sunburst')
    await waitFor(() => expect(lastSpec()).toMatchObject({ nestBreakdowns: true, events: [{ aggregation: SUM }] }))
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
  })

  it('has its parts in a file, and a picture to share', async () => {
    await openSunburst()
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
    expect(button('Share')).toBeTruthy()
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('pug-insights-sunburst.csv')
    const lines = (await blob.text()).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines.slice(0, 2)).toEqual(['country,city,Value', 'Italy,Naples,300'])
  })

  it('goes to a dashboard as it is drawn', async () => {
    await openSunburst()
    await screen.findByRole('button', { name: 'Show the parts of Italy' })
    fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      {
        viewMode: SUNBURST,
        content: { value: { spec: { nestBreakdowns: true, breakdownLimit: 25, breakdowns: [{}, {}] } } },
      },
    ])
  })

  it.each([
    ['nothing happened', trends({}), 'No events recorded in this period'],
    ['the server is older and sends its lines', LINES, "This server doesn't support this kind of chart yet"],
  ])('says so where %s, with nothing to take away', async (_, answer, message) => {
    rpc.query.mockResolvedValue(answer)
    await openSunburst()
    expect(await screen.findByText(message)).toBeTruthy()
    for (const name of ['Download CSV', 'Share']) expect(button(name), name).toBeNull()
  })

  it('splits a count of sessions too, and goes to a dashboard with it', async () => {
    await openSunburst()
    await pick('insight Trends', 'Sessions')
    const counted = { events: [], session: { metric: SESSIONS }, breakdowns: [{}, {}], nestBreakdowns: true }
    await waitFor(() => expect(lastSpec()).toMatchObject(counted))
    expect(await screen.findByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    const [save] = rpc.addTiles.mock.calls[0] ?? []
    expect(save.tiles).toMatchObject([{ viewMode: SUNBURST, content: { value: { spec: counted } } }])
    // The app holds back a save that breaks a rule of its client.
    expect(validator.validate(DashboardsServiceAddTilesRequestSchema, save).kind).toBe('valid')
  })

  it('splits no other measure of sessions, and says so', async () => {
    await openSunburst()
    await pick('insight Trends', 'Sessions')
    await pick('measure Sessions', 'Bounce rate')
    await waitFor(() => expect(lastSpec()).toMatchObject({ session: { metric: BOUNCE_RATE }, nestBreakdowns: false }))
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect([isOff('Sunburst'), isOff('Area'), !!button('Weekday and hour')]).toEqual([true, false, false])
    fireEvent.focus(screen.getByRole('button', { name: 'Sunburst' }))
    const reason = 'Needs the number of sessions and two or more breakdowns'
    expect(await screen.findByText(reason, { ignore: '[hidden]' })).toBeTruthy()
  })

  it("isn't kept from sessions by a trend's formula, which nobody sees there", async () => {
    await open(asked([row()], undefined, [{ expression: 'A * 2', name: '' }]))
    await pick('insight Trends', 'Sessions')
    await pick('view Line', 'Sunburst')
    await waitFor(() => expect(lastSpec()).toMatchObject({ session: {}, nestBreakdowns: true }))
  })
})
