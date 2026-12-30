import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
  SessionMetric,
  SessionQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { COUNTRIES } from '@/test/nested-answers'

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

const View = DashboardTileViewMode
const RANGE = { from: new Date(Date.UTC(2026, 0, 5)), to: new Date(Date.UTC(2026, 0, 12)) }

const LINES = create(InsightQuerySpecSchema, {
  insightType: InsightType.TRENDS,
  events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
  breakdowns: [{ property: 'country' }, { property: 'city' }],
  breakdownLimit: 25,
})
const NESTED = { ...LINES, nestBreakdowns: true }

const answerOf = (spec: InsightQuerySpec | undefined) =>
  create(QueryResponseSchema, {
    result: {
      case: 'trends',
      value: spec?.nestBreakdowns
        ? { nestedTotals: COUNTRIES }
        : {
            series: [
              {
                eventKind: 'purchase',
                breakdown: { country: 'Spain' },
                points: [{ time: timestampFromDate(RANGE.from), value: 4 }],
              },
            ],
          },
    },
  })
const tileOf = (spec: InsightQuerySpec, more: MessageInitShape<typeof DashboardTileSchema> = {}) =>
  create(DashboardTileSchema, {
    id: 't1',
    content: { case: 'insight', value: { spec } },
    viewMode: View.SUNBURST,
    ...more,
  })
const tile = (spec: InsightQuerySpec, more?: MessageInitShape<typeof DashboardTileSchema>) => (
  <DashboardInsightContent
    tile={tileOf(spec, more)}
    query={create(QueryRequestSchema, { spec })}
    defaultTimeRange={undefined}
    timeRangeOverride={RANGE}
    granularityOverride={Granularity.DAY}
    queryKeyPrefix="test-tile"
  />
)
const show = (...args: Parameters<typeof tile>) =>
  render(tile(...args), { wrapper: ({ children }) => <Provider store={createStore()}>{children}</Provider> })
const sunburst = () => screen.queryByRole('img', { name: 'Sunburst chart' })

beforeEach(({ onTestFinished }) => {
  query.mockReset().mockImplementation(async ({ spec }: QueryRequest) => answerOf(spec))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  onTestFinished(() => void vi.restoreAllMocks())
})

it('has its rings and their table, which open in place, in its own number format', async () => {
  show(NESTED, {
    compare: ComparePeriod.PRIOR,
    visualization: { yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Show the parts of Italy' }))
  expect(sunburst()).toBeTruthy()
  expect(screen.getByRole('row', { name: /^Naples/ }).textContent).toBe('Naples$300.0060.0%')
  // It compares nothing, whatever is stored.
  expect(query.mock.calls.map(([{ spec }]) => spec.nestBreakdowns)).toEqual([true])
})

it('draws a count of sessions from one answer', async () => {
  const session = create(SessionQuerySchema, { metric: SessionMetric.SESSIONS })
  show({ ...NESTED, events: [], session })
  expect((await screen.findByRole('row', { name: /^Italy/ })).textContent).toBe('Italy50050.0%')
  expect(sunburst()).toBeTruthy()
  expect(query.mock.calls.map(([{ spec }]) => spec)).toMatchObject([{ session, nestBreakdowns: true }])
})

it('is a line where its query is not for nested totals', async () => {
  show(LINES)
  expect((await screen.findAllByText(/Spain/)).length).toBeGreaterThan(0)
  expect(sunburst()).toBeNull()
})

it('keeps its lines until the first nested totals are there', async () => {
  const { rerender } = show(LINES, { viewMode: View.LINE })
  await screen.findAllByText(/Spain/)
  let answer = () => {}
  query.mockImplementation(
    ({ spec }: QueryRequest) => new Promise(resolve => void (answer = () => resolve(answerOf(spec)))),
  )
  await act(async () => rerender(tile(NESTED)))
  // It asks in a timer, and an answer given before that would be lost.
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(screen.queryByText("This server doesn't support this kind of chart yet")).toBeNull()
  expect(screen.getAllByText(/Spain/).length).toBeGreaterThan(0)
  await act(async () => answer())
  expect(sunburst()).toBeTruthy()
})

it('says that an older server has no such chart', async () => {
  query.mockResolvedValue(answerOf(LINES))
  show(NESTED)
  expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
})

it('is drawn on a public link as on the board', () => {
  render(
    <Provider store={createStore()}>
      <SharedTileBody
        renderedTile={create(RenderedTileSchema, {
          tile: tileOf(NESTED),
          outcome: { case: 'result', value: answerOf(NESTED) },
        })}
        granularity={Granularity.DAY}
        timeZone="UTC"
        timeRange={RANGE}
      />
    </Provider>,
  )
  expect(sunburst()).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Show the parts of Italy' })).toBeTruthy()
})
