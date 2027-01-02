import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackEvent } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tileLinks } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { clickFound } from '@/test/click-found'
import { EIGHT_WEEKS, type WeekdayHourAnswer, weekOf } from '@/test/weekday-hour-answers'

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
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent: vi.fn(),
}))

const Insights = (await import('./index.page')).default

const { WEEKDAY_HOUR, TRENDS, FUNNEL } = InsightType
const { TOTAL, UNIQUE_USERS, SUM } = AggregationType

const answer = (value: WeekdayHourAnswer) => create(QueryResponseSchema, { result: { case: 'weekdayHour', value } })
const NO_TREND = create(QueryResponseSchema, { result: { case: 'trends', value: {} } })

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
let store = createStore()
const show = () =>
  act(async () => {
    render(
      <Provider store={store}>
        <Insights />
      </Provider>,
    )
  })
const draw = async (params: Record<string, string>, from = jan(6), to = new Date(jan(11).getTime() - 1)) => {
  const search = new URLSearchParams({
    gr: String(Granularity.HOUR),
    tf: String(from.getTime()),
    tt: String(to.getTime()),
    ...params,
  })
  window.history.replaceState(null, '', `/insights?${search}`)
  await show()
}
const row = (more: object = {}) => ({ kind: 'page_view', filters: [], ...more })
const rows = (...entries: object[]) => ({ ef: JSON.stringify(entries) })
const open = (more: object = {}, ...range: Date[]) => draw({ it: String(WEEKDAY_HOUR), ...rows(row(more)) }, ...range)

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const lastSpec = () => requests().at(-1)?.spec
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const select = async (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}
const addressed = () => new URLSearchParams(window.location.search).get('it')
const isOff = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
const reasonOf = async (name: string, reason: string) => {
  fireEvent.focus(screen.getByRole('button', { name }))
  // The breakdown that is off beside it keeps the same words out of sight.
  return screen.findByText(reason, { ignore: '[hidden]' })
}

beforeEach(() => {
  store = createStore()
  rpc.getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'page_view' }],
      customPropertyKeys: [{ name: 'amount', valueType: PropertyValueType.FLOAT }],
    }),
  )
  rpc.query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) =>
      spec?.insightType === WEEKDAY_HOUR ? answer(EIGHT_WEEKS) : NO_TREND,
    )
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  vi.mocked(trackEvent).mockReset()
})

describe('Weekday and hour', () => {
  it('is a view of Trends that asks for the hours of a week, and a line again after it', async () => {
    await draw(rows(row({ aggregation: UNIQUE_USERS })))
    await waitFor(() => expect(lastSpec()?.insightType).toBe(TRENDS))
    await select('view Line', 'Weekday and hour')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(WEEKDAY_HOUR))
    expect(lastSpec()).toMatchObject({
      events: [{ event: { kind: 'page_view' }, aggregation: UNIQUE_USERS }],
      breakdowns: [],
      formulas: [],
    })
    // A chart by the hour takes 14 days at most, and this one is sent as whole days whatever was picked.
    expect(requests().at(-1)?.granularity).toBe(Granularity.DAY)
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
    expect(await screen.findByRole('grid', { name: 'Weekday and hour' })).toBeTruthy()
    expect(button('insight Trends')).toBeTruthy()
    expect(addressed()).toBe(String(WEEKDAY_HOUR))
    for (const name of ['Event', 'Formula', /^granularity/, /^compare/, /^analysis/, /^notes/]) {
      expect(button(name), String(name)).toBeNull()
    }

    await select('view Weekday and hour', 'Line')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(TRENDS))
    expect(requests().at(-1)?.granularity).toBe(Granularity.HOUR)
    expect(screen.queryByRole('grid')).toBeNull()
    expect(addressed()).toBe(String(TRENDS))
  })

  it('opens from its address, with everything a chart can do', async () => {
    await open()
    expect(await screen.findByRole('grid')).toBeTruthy()
    expect(button('view Weekday and hour')).toBeTruthy()
    for (const name of ['Download CSV', 'Share', 'Add to dashboard']) expect(button(name), name).toBeTruthy()
    expect(requests()).toHaveLength(1)
    expect(trackEvent).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ insightType: 'weekday_hour', measures: 'total' }),
    )
  })

  it.each([
    ['two events', rows(row(), row({ kind: 'sign_up' })), 'Needs one event and no breakdown'],
    ['a breakdown', { ...rows(row()), bd: JSON.stringify(['$os']) }, 'Needs one event and no breakdown'],
    [
      'a formula',
      { ...rows(row()), fm: JSON.stringify([{ expression: 'A * 2', name: '' }]) },
      "Doesn't go with a formula",
    ],
    ['a sum', rows(row({ aggregation: SUM, aggregationProperty: 'amount' })), 'Needs total events or unique users'],
  ])('is off for %s, which it says, and an address with it draws a line', async (_, params, reason) => {
    await draw({ it: String(WEEKDAY_HOUR), ...params })
    await waitFor(() => expect(lastSpec()?.insightType).toBe(TRENDS))
    expect(addressed()).toBe(String(TRENDS))
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect([isOff('Weekday and hour'), isOff('Area')]).toEqual([true, false])
    expect(await reasonOf('Weekday and hour', reason)).toBeTruthy()
  })

  it('has no other measure and no breakdown while it is on, and says why', async () => {
    await open()
    await screen.findByRole('grid')
    fireEvent.click(screen.getByRole('button', { name: 'measure Total events' }))
    for (const name of ['Total events', 'Unique users']) expect(isOff(name), name).toBe(false)
    for (const name of ['Avg per user', 'Sum', 'Median', 'Different values']) expect(isOff(name), name).toBe(true)
    expect(await reasonOf('Sum', "Doesn't go with Weekday and hour")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unique users' }))
    await waitFor(() => expect(lastSpec()?.events[0].aggregation).toBe(UNIQUE_USERS))
    expect(lastSpec()?.insightType).toBe(WEEKDAY_HOUR)
    expect(isOff('Breakdown')).toBe(true)
  })

  it("isn't a view of sessions, which are a line there", async () => {
    await open()
    await screen.findByRole('grid')
    await select('insight Trends', 'Sessions')
    await waitFor(() => expect(lastSpec()?.session).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect(button('Area')).toBeTruthy()
    expect(button('Weekday and hour')).toBeNull()
  })

  it('waits for the rows it goes with, and is back with them', async () => {
    await open()
    await screen.findByRole('grid')
    await select('insight Trends', 'Funnel')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(FUNNEL))
    await select('insight Funnel', 'Trends')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(WEEKDAY_HOUR))
    expect(lastSpec()?.events[0].aggregation).toBe(TOTAL)
  })

  // The sidebar opens the page as it was left, and the address only has what is drawn.
  it('still waits for them after a look at another page', async () => {
    await open()
    await screen.findByRole('grid')
    await select('insight Trends', 'Funnel')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(FUNNEL))
    cleanup()
    await show()
    await select('insight Funnel', 'Trends')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(WEEKDAY_HOUR))
  })

  // Half a day more at the start would change the numbers.
  it('starts where its tile does on a board by hour, whose link it opens from', async () => {
    const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 0, day, hour, minute))
    const spec = create(InsightQuerySpecSchema, {
      insightType: WEEKDAY_HOUR,
      events: [{ event: { kind: 'page_view' } }],
    })
    const board = { range: { from: at(6, 12, 30), to: at(7, 12, 30) }, granularity: Granularity.HOUR, timeZone: 'UTC' }
    window.history.replaceState(null, '', tileLinks(spec, board).insights)
    await show()
    await waitFor(() => expect(requests()).toHaveLength(1))
    const [{ timeRange, granularity }] = requests()
    expect([tsToDate(timeRange?.from), granularity]).toEqual([at(6, 12), Granularity.DAY])
  })

  it('says how long a range it takes, and asks nothing past it', async () => {
    await open({}, new Date(Date.UTC(2024, 11, 1)))
    expect(await screen.findByText('Needs a time range of at most 365 days')).toBeTruthy()
    expect(rpc.query).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Add to dashboard' }).hasAttribute('disabled')).toBe(true)
  })

  it.each([
    ['no hour of the range is over', () => undefined, 'No full hour in this time range yet'],
    ['nothing happened', () => 0, 'No events recorded in this period'],
  ])('says so where %s, with nothing to take away', async (_, value, message) => {
    rpc.query.mockResolvedValue(answer(weekOf(value)))
    await open()
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByRole('grid')).toBeNull()
    for (const name of ['Download CSV', 'Share']) expect(button(name), name).toBeNull()
  })

  it('has its hours in a file, with how many of each there were', async () => {
    rpc.query.mockResolvedValue(answer(weekOf((weekday, hour) => (weekday === 7 ? undefined : weekday * 100 + hour))))
    await open({ aggregation: UNIQUE_USERS })
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('pug-insights-weekday-hour.csv')
    const lines = (await blob.text()).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines).toHaveLength(1 + 168 + 1)
    expect([lines[0], lines[1], lines[42], lines[168]]).toEqual([
      'Weekday,Hour,Unique users per hour,Hours counted',
      'Monday,0,100,8',
      'Tuesday,17,217,8',
      'Sunday,23,,0',
    ])
  })

  it('goes to a dashboard as it is drawn', async () => {
    await open()
    await screen.findByRole('grid')
    fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
    await clickFound(screen.findByRole('option', { name: 'Growth' }))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      {
        displayName: 'Weekday and hour · page_view',
        viewMode: DashboardTileViewMode.WEEKDAY_HOUR,
        content: { value: { spec: { insightType: WEEKDAY_HOUR, events: [{ aggregation: TOTAL }] } } },
      },
    ])
  })
})
