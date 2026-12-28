import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'
import { errorFromBody } from '@/test/rpc-errors'
import { sessionAnswer } from '@/test/session-answers'
import refusal from '../overview/__fixtures__/session-stats-unknown-type.json'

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

const { TRENDS, SESSION_STATS } = InsightType
const { SESSIONS, AVG_DURATION, BOUNCE_RATE, ENTRY } = SessionMetric
const { KPI, LINE, TABLE } = DashboardTileViewMode

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
const RANGE = { from: jan(6), to: new Date(jan(11).getTime() - 1) }
// The days average 20, and the range's own rate is 13. In the five days before them it was 26, and nobody came on the
// first.
const NOW = [50, undefined, 10, 0, undefined]
const BEFORE = [undefined, 40, 30, undefined, 20]
const answer = (request: QueryRequest) =>
  tsToDate(request.timeRange?.from)?.getTime() === RANGE.from.getTime()
    ? sessionAnswer(
        request,
        NOW,
        13,
        request.spec?.breakdowns.length ? [{ $os: 'iOS' }, { $os: 'Android' }] : undefined,
      )
    : sessionAnswer(request, BEFORE, 26)

const ofSessions = (metric: SessionMetric, breakdowns: string[] = []) =>
  create(InsightQuerySpecSchema, {
    insightType: TRENDS,
    session: { metric, scope: { kind: 'page_view' } },
    breakdowns: breakdowns.map(property => ({ property })),
    breakdownLimit: breakdowns.length > 0 ? 25 : 0,
    includeCookieless: true,
  })

const show = (
  spec: InsightQuerySpec,
  viewMode: DashboardTileViewMode,
  more: MessageInitShape<typeof DashboardTileSchema> = {},
  tile: DashboardTile | undefined = create(DashboardTileSchema, {
    id: 't1',
    content: { case: 'insight', value: { spec } },
    viewMode,
    ...more,
  }),
) =>
  render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        tile={tile}
        query={create(QueryRequestSchema, { spec })}
        defaultTimeRange={undefined}
        timeRangeOverride={RANGE}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="test-tile"
      />
    </Provider>,
  )

const specs = () => query.mock.calls.map(([request]) => (request as QueryRequest).spec as InsightQuerySpec)
const beside = (text: string) => screen.getByText(text).nextElementSibling?.textContent

beforeEach(() => {
  query.mockReset().mockImplementation(async (request: QueryRequest) => answer(request))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
})

describe('a tile of sessions', () => {
  it.each([
    ['a number', KPI],
    ['a line', LINE],
  ])("has the whole range's own rate as %s", async (_, viewMode) => {
    show(ofSessions(BOUNCE_RATE), viewMode)
    expect(await screen.findByText('13.0%')).toBeTruthy()
    expect(screen.queryByText('20.0%')).toBeNull()
    expect(screen.queryByText('avg')).toBeNull()
    expect(specs().map(({ insightType }) => insightType)).toEqual([SESSION_STATS])
  })

  // Several rates make no number, nor do several durations.
  it.each([
    ['a rate', BOUNCE_RATE, SESSION_STATS, '13.0%'],
    ['a count', SESSIONS, TRENDS, '60'],
  ])('has %s of them all as its number, whatever it is split by', async (_, metric, insightType, number) => {
    show(ofSessions(metric, ['$os']), KPI)
    expect(await screen.findByText(number)).toBeTruthy()
    expect(specs()).toMatchObject([{ insightType, breakdowns: [], breakdownLimit: 0 }])
  })

  // The server refuses to count entries without a split.
  it('keeps the split of entry pages, also as a number', async () => {
    show(ofSessions(ENTRY, ['$pathname']), KPI)
    await waitFor(() =>
      expect(specs()).toMatchObject([{ breakdowns: [{ property: '$pathname' }], breakdownLimit: 25 }]),
    )
  })

  it('keeps its split in every other view', async () => {
    show(ofSessions(BOUNCE_RATE, ['$os']), TABLE)
    expect((await screen.findAllByText('iOS')).length).toBeGreaterThan(0)
    expect(specs()).toMatchObject([{ insightType: TRENDS, breakdowns: [{ property: '$os' }], breakdownLimit: 25 }])
  })

  it('compares the numbers of both ranges, where fewer bounces are better', async () => {
    const { container } = show(ofSessions(BOUNCE_RATE), KPI, { compare: ComparePeriod.PRIOR })
    const change = await screen.findByText('50.0%')
    expect(change.className).toContain('text-positive')
    expect(specs().map(({ insightType }) => insightType)).toEqual([SESSION_STATS, SESSION_STATS])
    expect(container.querySelector('[aria-hidden].text-positive')).toBeTruthy()
  })

  it('has a longer visit as better', async () => {
    show(ofSessions(AVG_DURATION), KPI, { compare: ComparePeriod.PRIOR })
    expect((await screen.findByText('50.0%')).className).toContain('text-negative')
    expect(screen.getByText('13s')).toBeTruthy()
  })

  it('draws the period before under the same days, whichever of them nobody came', async () => {
    const { container } = show(ofSessions(BOUNCE_RATE), LINE, { compare: ComparePeriod.PRIOR })
    const dashed = () => container.querySelector('path[stroke-dasharray]')?.getAttribute('d')
    // The first of those days had nobody, so the line starts to the right of the edge.
    await waitFor(() => expect(Number(dashed()?.match(/^M([\d.]+),/)?.[1])).toBeGreaterThan(0))
    expect(screen.getByText('Dashed line is the previous period')).toBeTruthy()
  })

  it.each([
    ['a number', KPI],
    ['a line', LINE],
  ])('says as %s that it averages the days where the server is too old to know', async (_, viewMode) => {
    query.mockImplementation(async (request: QueryRequest) => {
      if (request.spec?.insightType === SESSION_STATS) throw errorFromBody(refusal)
      return answer(request)
    })
    show(ofSessions(BOUNCE_RATE), viewMode)
    expect(await screen.findByText('20.0%')).toBeTruthy()
    expect(screen.getByText('avg')).toBeTruthy()
    if (viewMode === LINE) expect(beside('20.0%')).toBe('avg')
  })
})

// It has its numbers in the tiles above it.
it("leaves the Overview's chart with the question of a trend", async () => {
  render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        viewMode={LINE}
        query={create(QueryRequestSchema, { spec: ofSessions(BOUNCE_RATE) })}
        defaultTimeRange={undefined}
        timeRangeOverride={RANGE}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="traffic"
        hideSummary
      />
    </Provider>,
  )
  await waitFor(() => expect(specs().map(({ insightType }) => insightType)).toEqual([TRENDS]))
})
