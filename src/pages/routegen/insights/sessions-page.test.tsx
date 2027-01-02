import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { clickFound } from '@/test/click-found'
import { sessionAnswer } from '@/test/session-answers'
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

const { TRENDS, SESSION_STATS } = InsightType
const { SESSIONS, AVG_DURATION, BOUNCE_RATE } = SessionMetric

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
// Five days, with nobody on the second and the last. The days average 20, and the range's own rate is 13.
const NOW = [50, undefined, 10, 0, undefined]
const OWN = 13
// The five days before them, without anybody on the first.
const BEFORE = [undefined, 40, 30, undefined, 20]

const answer = (request: QueryRequest) =>
  tsToDate(request.timeRange?.from)?.getTime() === jan(6).getTime()
    ? sessionAnswer(request, NOW, OWN)
    : sessionAnswer(request, BEFORE, 29)

const draw = async (params: Record<string, string>) => {
  const search = new URLSearchParams({
    gr: String(Granularity.DAY),
    tf: String(jan(6).getTime()),
    tt: String(jan(11).getTime() - 1),
    ...params,
  })
  window.history.replaceState(null, '', `/insights?${search}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const open = (sessionMetric?: SessionMetric, more: Record<string, string> = {}, kind = 'page_view') =>
  draw({ it: String(SESSION_STATS), ef: JSON.stringify([{ kind, filters: [], sessionMetric }]), ...more })

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const lastSpec = () => requests().at(-1)?.spec
const beside = (text: string) => screen.getByText(text).nextElementSibling?.textContent
const select = async (button: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: button }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}

beforeEach(() => {
  rpc.getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  rpc.query.mockReset().mockImplementation(async (request: QueryRequest) => answer(request))
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  vi.mocked(trackEvent).mockReset()
})

describe('a chart of sessions', () => {
  it('comes after Trends in the menu, with the first event of a trend and none of its other rows', async () => {
    expect(insightTypes().map(({ label }) => label)).toEqual(expect.arrayContaining(['Trends', 'Sessions']))
    expect(insightTypes()[1].label).toBe('Sessions')
    const row = (kind: string) => ({ kind, filters: [], aggregation: AggregationType.UNIQUE_USERS })
    await draw({
      ef: JSON.stringify([row('page_view'), row('sign_up')]),
      fm: JSON.stringify([{ expression: 'A / B', name: 'Rate' }]),
    })
    await waitFor(() => expect(lastSpec()?.events).toHaveLength(2))
    expect(screen.getByLabelText('Formula')).toBeTruthy()

    await select('insight Trends', 'Sessions')
    await waitFor(() => expect(lastSpec()?.session?.metric).toBe(SESSIONS))
    expect(lastSpec()).toMatchObject({
      insightType: TRENDS,
      events: [],
      formulas: [],
      session: { scope: { kind: 'page_view' } },
      includeCookieless: true,
    })
    for (const request of requests()) expect(validator.validate(QueryRequestSchema, request).kind).toBe('valid')
    expect(screen.queryByLabelText('Formula')).toBeNull()
    for (const name of ['Event', 'Formula']) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByText('Cookieless included')).toBeNull()
    expect(await screen.findByText('60')).toBeTruthy()
  })

  it('says what a filter does in each of its two places', async () => {
    await open()
    expect(screen.getByText('The filters below pick whole visits.')).toBeTruthy()
    fireEvent.focus(document.querySelector('.cursor-help') as HTMLElement)
    expect(await screen.findByText("To count only some of a visit's pages, filter the event's own row.")).toBeTruthy()

    await select('insight Sessions', 'Trends')
    expect(screen.queryByText('The filters below pick whole visits.')).toBeNull()
  })

  it('opens without an event, asks about any, and takes a measure', async () => {
    await draw({ it: String(SESSION_STATS) })
    expect(screen.getByText('Any event')).toBeTruthy()
    await waitFor(() => expect(lastSpec()?.session).toMatchObject({ metric: SESSIONS, scope: { kind: '' } }))

    await select('measure Sessions', 'Bounce rate')
    expect(await screen.findByText('13.0%')).toBeTruthy()
    const { searchParams } = new URL(window.location.href)
    expect([searchParams.get('it'), JSON.parse(searchParams.get('ef') ?? '')]).toEqual([
      String(SESSION_STATS),
      [{ kind: '', filters: [], sessionMetric: BOUNCE_RATE }],
    ])
    expect(trackEvent).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ insightType: 'session_stats', sessionMetric: 'bounce_rate' }),
    )
  })

  it("heads a rate with the whole range's own, between its lowest and highest day", async () => {
    await open(BOUNCE_RATE)
    expect(await screen.findByText('13.0%')).toBeTruthy()
    expect([beside('lowest'), beside('highest')]).toEqual(['0.0%', '50.0%'])
    expect(requests()).toHaveLength(1)
    expect(lastSpec()).toMatchObject({ insightType: TRENDS, session: { metric: BOUNCE_RATE } })
    // The days' average.
    expect(screen.queryByText('20.0%')).toBeNull()
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy()
  })

  it('says that it averages the days where the server is too old to know', async () => {
    rpc.query.mockImplementation(async (request: QueryRequest) => sessionAnswer(request, NOW))
    await open(BOUNCE_RATE)
    expect(await screen.findByText('20.0%')).toBeTruthy()
    expect(beside('20.0%')).toBe('avg')
  })

  it('is split by its breakdown', async () => {
    rpc.query.mockImplementation(async (request: QueryRequest) =>
      sessionAnswer(request, NOW, OWN, [{ $os: 'iOS' }, { $os: 'Android' }]),
    )
    await open(BOUNCE_RATE, { bd: JSON.stringify(['$os']) })
    expect(await screen.findByText('Android')).toBeTruthy()
    expect(screen.getByText('iOS')).toBeTruthy()
    expect(lastSpec()).toMatchObject({ insightType: TRENDS, breakdowns: [{ property: '$os' }] })
    expect(lastSpec()?.breakdownLimit).toBeGreaterThan(0)
  })

  // An average of an event can't: it has no value for a day without one, so its line would slip under other days.
  it('is compared with the period before, whichever days nobody came', async () => {
    await open(BOUNCE_RATE)
    await screen.findByText('13.0%')
    await select('compare Off', 'Previous period')
    expect(await screen.findByText('Dashed line is the previous period')).toBeTruthy()
    const [now, before] = requests()
    expect(before.spec).toEqual(now.spec)
    expect(tsToDate(before.timeRange?.from)).toEqual(jan(1))
    expect(new URLSearchParams(window.location.search).get('compare')).toBe('prior')
  })

  it('has its days in a file, under its measure', async () => {
    await open(BOUNCE_RATE)
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('pug-insights-sessions.csv')
    expect((await blob.text()).replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      'Date,Bounce rate',
      '2026-01-06,50',
      '2026-01-07,',
      '2026-01-08,10',
      '2026-01-09,0',
      '2026-01-10,',
      '',
    ])
  })

  it('takes a target line in its own unit', async () => {
    await open(BOUNCE_RATE)
    await screen.findByText('13.0%')
    fireEvent.click(screen.getByRole('button', { name: /^analysis/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add target line' }))
    expect(screen.getByRole('textbox', { name: 'Target in %' })).toBeTruthy()
  })

  it('goes to a dashboard as it is drawn, under its measure', async () => {
    await open(AVG_DURATION, { bd: JSON.stringify(['$os']) })
    await select('view Line', 'Area')
    fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
    await clickFound(screen.findByRole('option', { name: 'Growth' }))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      {
        displayName: 'Session duration · page_view',
        viewMode: DashboardTileViewMode.AREA,
        visualization: {},
        content: {
          value: {
            spec: {
              insightType: TRENDS,
              events: [],
              session: { metric: AVG_DURATION, scope: { kind: 'page_view' } },
              breakdowns: [{ property: '$os' }],
            },
          },
        },
      },
    ])
  })
})
