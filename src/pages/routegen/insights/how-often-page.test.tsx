import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { type HowOftenAnswer, SUMS, TIMES } from '@/test/how-often-answers'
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

const { HOW_OFTEN, TRENDS } = InsightType
const { TOTAL, UNIQUE_USERS, SUM, AVG } = AggregationType

const answer = (value: HowOftenAnswer) => create(QueryResponseSchema, { result: { case: 'howOften', value } })

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
const draw = async (params: Record<string, string>, from = jan(6), to = new Date(jan(11).getTime() - 1)) => {
  const search = new URLSearchParams({
    gr: String(Granularity.HOUR),
    tf: String(from.getTime()),
    tt: String(to.getTime()),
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
const row = (more: object = {}) => ({ kind: 'purchase', filters: [], ...more })
const open = (more: object = {}, ...range: Date[]) =>
  draw({ it: String(HOW_OFTEN), ef: JSON.stringify([row(more)]) }, ...range)

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const lastSpec = () => requests().at(-1)?.spec
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const select = async (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}

beforeEach(() => {
  rpc.getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'purchase' }],
      customPropertyKeys: [{ name: 'amount', valueType: PropertyValueType.FLOAT }],
    }),
  )
  rpc.query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) => answer(spec?.events[0]?.aggregation === SUM ? SUMS : TIMES))
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  vi.mocked(trackEvent).mockReset()
})

describe('How often', () => {
  it('comes after New and lost, and asks how many times each person did the first event of a trend', async () => {
    const labels = insightTypes().map(({ label }) => label)
    expect(labels[labels.indexOf('New and lost') + 1]).toBe('How often')
    rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: {} } }))
    await draw({
      ef: JSON.stringify([row({ aggregation: UNIQUE_USERS }), { kind: 'sign_up', filters: [] }]),
      bd: JSON.stringify(['$os']),
      fm: JSON.stringify([{ expression: 'A / B', name: 'Rate' }]),
    })
    await waitFor(() => expect(lastSpec()?.insightType).toBe(TRENDS))

    rpc.query.mockResolvedValue(answer(TIMES))
    await select('insight Trends', 'How often')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(HOW_OFTEN))
    expect(lastSpec()).toMatchObject({
      events: [{ event: { kind: 'purchase' }, aggregation: TOTAL, aggregationProperty: '' }],
      breakdowns: [],
      breakdownLimit: 0,
      formulas: [],
    })
    expect(validator.validate(QueryRequestSchema, requests().at(-1) as QueryRequest).kind).toBe('valid')
    expect(await screen.findByText('times per person')).toBeTruthy()
    for (const name of ['Event', 'Formula', 'Breakdown', /^granularity/, /^view/, /^compare/, /^analysis/, /^notes/]) {
      expect(button(name), String(name)).toBeNull()
    }
  })

  it('has its numbers, and everything a chart can do', async () => {
    await open()
    expect(await screen.findByText('2.8')).toBeTruthy()
    expect(screen.getByText('only once').nextElementSibling?.textContent).toBe('38%')
    for (const name of ['Download CSV', 'Share', 'Add to dashboard']) expect(button(name), name).toBeTruthy()
    expect(trackEvent).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ insightType: 'how_often', eventCount: 1, breakdownCount: 0, measures: 'total' }),
    )
  })

  it('adds a property up for each person, once one is picked', async () => {
    await open()
    await screen.findByText('2.8')
    await select('measure Times per person', 'Sum per person')
    expect(await screen.findByText('Select a property to run this aggregation')).toBeTruthy()
    expect(requests()).toHaveLength(1)

    fireEvent.click(screen.getByText('Select numeric property'))
    await act(async () => fireEvent.click(await screen.findByText('amount')))
    await waitFor(() =>
      expect(lastSpec()?.events[0]).toMatchObject({ aggregation: SUM, aggregationProperty: 'amount' }),
    )
    expect(await screen.findByText('per person')).toBeTruthy()
    expect(screen.queryByText('only once')).toBeNull()
  })

  // An average of all purchases says nothing of a person, and a sum is what's nearest.
  it('takes the measure of a trend that comes nearest', async () => {
    await open({ aggregation: AVG, aggregationProperty: 'amount' })
    await waitFor(() =>
      expect(lastSpec()?.events[0]).toMatchObject({ aggregation: SUM, aggregationProperty: 'amount' }),
    )
    expect(button('measure Sum per person')).toBeTruthy()
  })

  it('leaves out visitors who rejected tracking, whatever it measures, and says so', async () => {
    await open()
    await screen.findByText('2.8')
    await act(async () => fireEvent.click(screen.getByText('Cookieless excluded')))
    await waitFor(() => expect(lastSpec()?.includeCookieless).toBe(true))
  })

  it('says that nobody did it, with nothing to take away', async () => {
    rpc.query.mockResolvedValue(answer({ personCount: 0n, ranges: [] }))
    await open()
    expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
    for (const name of ['Download CSV', 'Share']) expect(button(name), name).toBeNull()
  })

  // The number of buckets is no concern of a chart without any, but each size of them has a longest range. January 9,
  // 2024, was no Sunday, when a week of ours starts.
  it.each([
    ['an hour', '2026-01-06T05:30Z', '2026-01-06T05:00Z', Granularity.DAY],
    ['a day in more than two weeks', '2025-12-20T05:30Z', '2025-12-20T00:00Z', Granularity.DAY],
    ['the day that was picked in more than a year', '2024-01-09T00:00Z', '2024-01-09T00:00Z', Granularity.WEEK],
  ])('starts on %s', async (_, from, start, granularity) => {
    await open({}, new Date(from))
    await waitFor(() => expect(requests()).toHaveLength(1))
    const [request] = requests()
    expect([tsToDate(request.timeRange?.from), request.granularity]).toEqual([new Date(start), granularity])
    expect(validator.validate(QueryRequestSchema, request).kind).toBe('valid')
  })

  it('has its bars in a file, whose ranges are numbers', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
    expect(name).toBe('pug-insights-how-often.csv')
    expect(
      (await blob.text())
        .replace(/^\uFEFF/, '')
        .split('\r\n')
        .slice(0, 2),
    ).toEqual(['From,To,People,Share (%)', `1,1,790,${(790 / 2079) * 100}`])
  })

  it('goes to a dashboard under its own name', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Add to dashboard' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      {
        displayName: 'How often · purchase',
        viewMode: DashboardTileViewMode.HOW_OFTEN,
        content: { value: { spec: { insightType: HOW_OFTEN, events: [{ aggregation: TOTAL }], breakdowns: [] } } },
      },
    ])
  })
})
