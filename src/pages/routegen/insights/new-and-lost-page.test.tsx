import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackEvent } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { answerWith, type NewAndLostAnswer, periodFrom, WEEKS } from '@/test/new-and-lost-answers'
import { insightTypes } from './constants'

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

const { NEW_AND_LOST, TRENDS } = InsightType
const { HOUR, DAY, WEEK, MONTH } = Granularity
const { UNIQUE_USERS, TOTAL } = AggregationType

const answer = (value: NewAndLostAnswer) => create(QueryResponseSchema, { result: { case: 'newAndLost', value } })

const show = async (params: Record<string, string>) => {
  window.history.replaceState(null, '', `/insights?${new URLSearchParams(params)}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const over = (from: string, to = '2026-12-23T12:00:00Z') => ({
  tf: String(Date.parse(from)),
  tt: String(Date.parse(to)),
})
const row = (more: object = {}) => ({ kind: 'purchase', filters: [], ...more })
const open = (params: Record<string, string> = {}) =>
  show({ it: String(NEW_AND_LOST), gr: String(WEEK), ef: JSON.stringify([row()]), ...over('2026-11-29'), ...params })

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const lastRequest = () => requests().at(-1) as QueryRequest
const lastSpec = () => requests().at(-1)?.spec
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const isOff = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const select = async (chip: string, option: string) => {
  await press(chip)
  await press(option)
}
const reasonOf = async (name: string, reason: string) => {
  fireEvent.focus(screen.getByRole('button', { name }))
  return screen.findByText(reason, { ignore: '[hidden]' })
}
const addressed = (param: string) => new URLSearchParams(window.location.search).get(param)

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T12:00:00Z'), toFake: ['Date'] })
  rpc.getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'purchase' }, { name: 'sign_up' }] }))
  rpc.query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) =>
      spec?.insightType === NEW_AND_LOST
        ? answer(WEEKS)
        : create(QueryResponseSchema, { result: { case: 'trends', value: {} } }),
    )
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  vi.mocked(trackEvent).mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('New and lost', () => {
  it('comes after Retention, and opens by week over the last three months, for any event', async () => {
    const labels = insightTypes().map(({ label }) => label)
    expect(labels[labels.indexOf('Retention') + 1]).toBe('New and lost')
    await show({})
    await waitFor(() => expect(lastSpec()?.insightType).toBe(TRENDS))

    await select('insight Trends', 'New and lost')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(NEW_AND_LOST))
    expect(lastSpec()).toMatchObject({
      events: [{ event: { kind: '', filters: [] }, aggregation: TOTAL }],
      breakdowns: [],
      breakdownLimit: 0,
      formulas: [],
      includeCookieless: false,
    })
    expect(validator.validate(QueryRequestSchema, lastRequest()).kind).toBe('valid')
    expect(button('time Last 3 months')).toBeTruthy()
    expect(button('granularity Week')).toBeTruthy()
    // The Monday before September 24.
    expect([tsToDate(lastRequest().timeRange?.from), lastRequest().granularity]).toEqual([
      new Date('2026-09-21T00:00:00Z'),
      WEEK,
    ])
    expect(await screen.findByText('+260')).toBeTruthy()
    for (const name of ['Event', 'Formula', /^view/, /^analysis/, /^measure/]) {
      expect(button(name), String(name)).toBeNull()
    }
  })

  it.each([
    ['half a year by month', '2026-06-24', MONTH, MONTH],
    ['a month by day', '2026-11-23', DAY, WEEK],
  ])('stays on dates that hold four weeks: %s', async (_, from, picked, drawn) => {
    await show({ gr: String(picked), ef: JSON.stringify([row()]), ...over(from) })
    await select('insight Trends', 'New and lost')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(NEW_AND_LOST))
    expect(lastSpec()?.events).toMatchObject([{ event: { kind: 'purchase' } }])
    expect(lastRequest().granularity).toBe(drawn)
    expect(addressed('tf')).toBe(String(Date.parse(from)))
  })

  it('has its numbers, and everything a chart can do', async () => {
    await open()
    expect(await screen.findByText('+260')).toBeTruthy()
    expect(button('insight New and lost')).toBeTruthy()
    for (const name of ['Download CSV', 'Share', 'Add to dashboard', /^notes/i]) {
      expect(button(name), String(name)).toBeTruthy()
    }
    expect(requests()).toHaveLength(1)
    expect(trackEvent).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ insightType: 'new_and_lost', eventCount: 1, breakdownCount: 0 }),
    )
  })

  it.each([
    [DAY, 'New: for the first time ever. Stayed: on the day before too. Lost: on the day before, but not on this one.'],
    [
      WEEK,
      'New: for the first time ever. Stayed: in the week before too. Lost: in the week before, but not in this one.',
    ],
    [
      MONTH,
      'New: for the first time ever. Stayed: in the month before too. Lost: in the month before, but not in this one.',
    ],
  ])('says who is who, by the size of its bars (%i)', async (size, hint) => {
    await open({ gr: String(size) })
    expect(await screen.findByText(hint)).toBeTruthy()
  })

  // From one hour to the next, almost everybody is gone.
  it('goes by days at least, also where an address asks for hours', async () => {
    await open({ gr: String(HOUR), ...over('2026-12-16') })
    await waitFor(() => expect(requests()).toHaveLength(1))
    expect(lastRequest().granularity).toBe(DAY)
    await press('granularity Day')
    expect(['Hour', 'Day', 'Week', 'Month'].map(isOff)).toEqual([true, false, false, false])
    expect(await reasonOf('Hour', 'Too short to say who is lost')).toBeTruthy()
  })

  it('can go back to any event', async () => {
    await open()
    await press('purchase')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Any event' })))
    await waitFor(() => expect(lastSpec()?.events).toMatchObject([{ event: { kind: '' } }]))
  })

  it.each([
    ['purchase', 'Pug has this event since Dec 2. Whoever did it before that looks new in the first weeks.'],
    ['', 'Pug has events since Dec 2. Whoever came before that looks new in the first weeks.'],
  ])('says since when there is its event, or any (%j)', async (kind, line) => {
    const historyStartTime = timestampFromDate(new Date('2026-12-02T09:30:00Z'))
    rpc.query.mockResolvedValue(answer({ ...WEEKS, historyStartTime }))
    await open({ ef: JSON.stringify([row({ kind })]) })
    expect(await screen.findByText(line)).toBeTruthy()
  })

  it('is in the colour of its event', async () => {
    const colors: unknown[] = []
    for (const kind of ['purchase', 'sign_up']) {
      await open({ ef: JSON.stringify([row({ kind })]) })
      await screen.findByText('+260')
      colors.push(document.querySelector('.series-bar rect')?.getAttribute('fill'))
      cleanup()
    }
    expect(colors[0]).toMatch(/^#/)
    expect(colors[0]).not.toBe(colors[1])
  })

  it('has no split and no earlier period yet, and says so', async () => {
    await open({ bd: JSON.stringify(['$os']), compare: 'prior' })
    await screen.findByText('+260')
    expect(lastSpec()?.breakdowns).toEqual([])
    expect(screen.queryByText('break by')).toBeNull()
    expect(isOff('Breakdown')).toBe(true)
    expect(
      await reasonOf('Breakdown', 'No breakdown here yet. A filter on the event shows one part, such as one app.'),
    ).toBeTruthy()
    await press('compare Off')
    expect(isOff('Previous period')).toBe(true)
    expect(await reasonOf('Previous period', 'New and lost has no earlier period beside it yet')).toBeTruthy()
  })

  it('always leaves out visitors who rejected tracking, and says why', async () => {
    await show({
      gr: String(WEEK),
      ef: JSON.stringify([row({ aggregation: UNIQUE_USERS })]),
      cookieless: '1',
      ...over('2026-11-01'),
    })
    await waitFor(() => expect(lastSpec()).toMatchObject({ insightType: TRENDS, includeCookieless: true }))
    await select('insight Trends', 'New and lost')
    await waitFor(() => expect(lastSpec()).toMatchObject({ insightType: NEW_AND_LOST, includeCookieless: false }))
    expect(addressed('cookieless')).toBeNull()

    const asked = requests().length
    expect(isOff('Cookieless excluded')).toBe(true)
    expect(screen.getByRole('button', { name: 'Cookieless excluded' }).title).toBe(
      'Visitors who declined cookies get a new id every day, so each would look new. They are always left out here.',
    )
    await press('Cookieless excluded')
    expect(requests()).toHaveLength(asked)

    await select('insight New and lost', 'Trends')
    await waitFor(() => expect(lastSpec()).toMatchObject({ insightType: TRENDS, includeCookieless: true }))
  })

  it('has its groups in a file', async () => {
    await open()
    await screen.findByText('+260')
    await press('Download CSV')
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('pug-insights-new-and-lost.csv')
    expect((await blob.text()).split('\r\n')[3]).toBe('2026-12-13,500,60,1200,300')
  })

  it('goes to a dashboard under its own name', async () => {
    await open({ ef: JSON.stringify([row({ kind: '' })]) })
    await screen.findByText('+260')
    await press('Add to dashboard')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      {
        displayName: 'New and lost · Any event',
        viewMode: DashboardTileViewMode.NEW_AND_LOST,
        content: { value: { spec: { insightType: NEW_AND_LOST, events: [{ event: { kind: '' } }] } } },
      },
    ])
  })

  it.each([
    ['nobody ever did it', []],
    ['nobody did it on these dates', [periodFrom('2026-12-13T00:00:00Z', [0, 0, 0, 0])]],
  ])('says that %s, with nothing to take away', async (_, periods) => {
    rpc.query.mockResolvedValue(answer(answerWith(WEEK, periods)))
    await open()
    expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
    for (const name of ['Download CSV', 'Share']) expect(button(name), name).toBeNull()
  })
})
