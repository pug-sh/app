import { create, equals, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { toProtoTimeRange } from '@/lib/timestamp'
import { answerByDay, KINDS } from '@/test/funnel-points'
import { sentence } from '@/test/sentence'

const { query, list } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const { DashboardInsightContent } = await import('./insight-tile-content')
const { SharedTileBody } = await import('./shared-tile-body')

const NOW = new Date('2026-12-10T12:00:00Z')
const since = (day: string, label?: string): TimeRange => ({ from: new Date(`${day}T00:00:00Z`), to: NOW, label })
const LAST_7_DAYS = since('2026-12-03', 'Last 7 days')
const THIS_MONTH = since('2026-12-01', 'This month')

const saved = (more: MessageInitShape<typeof InsightQuerySpecSchema> = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    includePoints: true,
    events: KINDS.map(kind => ({ event: { kind } })),
    ...more,
  })
const tileOf = (spec = saved()) =>
  create(DashboardTileSchema, {
    id: 't1',
    // As the server saves every funnel.
    viewMode: DashboardTileViewMode.BAR_GROUPED,
    compare: ComparePeriod.PRIOR,
    content: { case: 'insight', value: { spec } },
  })
const board = (range: TimeRange, spec = saved()) =>
  render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        tile={tileOf(spec)}
        query={create(QueryRequestSchema, { spec })}
        defaultTimeRange={undefined}
        timeRangeOverride={range}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="test-over-time"
        compact
      />
    </Provider>,
  )
const asked = () => query.mock.calls.map(([request]) => request as QueryRequest)
const limitsAsked = () => asked().map(({ spec }) => spec?.conversionWindow?.seconds)
// Each answer waits until the test lets it go.
const holdAnswers = () => {
  const land: (() => void)[] = []
  query.mockImplementation(
    (request: QueryRequest) => new Promise(resolve => land.push(() => resolve(answerByDay(request)))),
  )
  return land
}
const dashed = (container: HTMLElement) => container.querySelector('path[stroke-dasharray="6,4"]')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  query.mockReset().mockImplementation(async (request: QueryRequest) => answerByDay(request))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
})
afterEach(() => vi.useRealTimers())

it('asks for the earlier period with the limit that this one got, and draws it dashed', async () => {
  const land = holdAnswers()
  const { container } = board(LAST_7_DAYS)
  await waitFor(() => expect(land).toHaveLength(1))
  // As the tile is saved, by which the server knows an answer that it keeps ready.
  const [{ spec }] = asked()
  expect(spec && equals(InsightQuerySpecSchema, spec, saved())).toBe(true)
  land[0]()
  expect(await screen.findByText('within 1 day')).toBeTruthy()

  await waitFor(() => expect(land).toHaveLength(2))
  expect(limitsAsked()).toEqual([undefined, 86_400n])
  land[1]()
  await waitFor(() => expect(dashed(container)).not.toBeNull())
  expect(container.querySelector('[data-open-end]')?.textContent).toBe('Still counting')
})

// Of 13 and a half days a day is the limit, and of the 14 whole ones before them a week.
it('has the earlier line where the server would give its dates another limit', async () => {
  const { container } = board(since('2026-11-27'))
  await waitFor(() => expect(dashed(container)).not.toBeNull())
  expect(screen.getByText('within 1 day')).toBeTruthy()
  const days = asked().map(({ timeRange }) => Number(timeRange?.to?.seconds) - Number(timeRange?.from?.seconds))
  expect(days.map(seconds => seconds / 86_400)).toEqual([13.5, 14])
})

it('gives both periods the limit of a whole month while this one still grows', async () => {
  const { container } = board(THIS_MONTH)
  expect(await screen.findByText('within 7 days')).toBeTruthy()
  await waitFor(() => expect(dashed(container)).not.toBeNull())
  expect(limitsAsked()).toEqual([604_800n, 604_800n])
})

it('keeps a limit somebody picked, and asks for both periods at once', async () => {
  const land = holdAnswers()
  board(THIS_MONTH, saved({ conversionWindow: { seconds: 7_200n } }))
  await waitFor(() => expect(land).toHaveLength(2))
  expect(limitsAsked()).toEqual([7_200n, 7_200n])
  for (const answered of land) answered()
  expect(await screen.findByText('within 2 hours')).toBeTruthy()
})

it('compares no part of a breakdown', async () => {
  const { container } = board(LAST_7_DAYS, saved({ breakdowns: [{ property: '$country' }] }))
  expect(await screen.findByRole('checkbox', { name: /Germany/ })).toBeTruthy()
  expect(screen.getByText(sentence('Dec 3 – Dec 8, the days that are final · within 1 day'))).toBeTruthy()
  expect(query).toHaveBeenCalledOnce()
  expect(dashed(container)).toBeNull()
})

it('says when the earlier period failed, and asks for it again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let isDown = true
  query.mockImplementation(async (request: QueryRequest) => {
    const isEarlier = Number(request.timeRange?.from?.seconds) * 1000 < LAST_7_DAYS.from.getTime()
    if (isEarlier && isDown) throw new Error('down')
    return answerByDay(request)
  })
  const { container } = board(LAST_7_DAYS)
  expect(await screen.findByText(/Compare unavailable/)).toBeTruthy()
  isDown = false
  fireEvent.click(screen.getByText('Retry'))
  await waitFor(() => expect(dashed(container)).not.toBeNull())
})

it('is the same line on a public page, which compares nothing', () => {
  const timeRange = toProtoTimeRange(LAST_7_DAYS)
  const outcome = answerByDay(create(QueryRequestSchema, { spec: saved(), timeRange, granularity: Granularity.DAY }))
  outcome.computedAt = timestampFromDate(NOW)
  const renderedTile = create(RenderedTileSchema, {
    tile: tileOf(),
    outcome: { case: 'result', value: outcome },
  })
  const { container } = render(
    <Provider store={createStore()}>
      <SharedTileBody renderedTile={renderedTile} granularity={Granularity.DAY} timeZone="UTC" asked={LAST_7_DAYS} />
    </Provider>,
  )
  expect(screen.getByText('within 1 day')).toBeTruthy()
  expect(container.querySelector('[data-open-end]')?.textContent).toBe('Still counting')
  expect(dashed(container)).toBeNull()
})
