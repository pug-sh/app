import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  TrendSeriesSchema,
  TrendsResultSchema,
  type TrendsUsualRangeSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// Upstream mounts the box only on a hover. Ours draws what goes in it, so draw that for the last bucket.
vi.mock('@/components/charts/tooltip', async () => {
  const { useChartStable } = await import('@/components/charts/chart-context')
  return {
    ChartTooltip: ({ content }: { content: (args: { point: Record<string, unknown> }) => ReactNode }) => {
      const { data } = useChartStable()
      return <aside>{content({ point: data[data.length - 1] })}</aside>
    },
  }
})

const { InsightTileView } = await import('./insight-tile-view')
const { SharedTileBody } = await import('./shared-tile-body')

const { LINE, AREA, BAR_GROUPED } = DashboardTileViewMode
const SAID = 'Shaded band is the usual range'
const EMPTY = 'No events recorded in this period'

// Climbs by five a day, with ups and downs, for long enough to have a trend.
const CLIMB = Array.from({ length: 20 }, (_, day) => 100 + 5 * day + [6, -9, 4, -2, 8][day % 5])
const day = (at: number) => timestampFromDate(new Date(Date.UTC(2026, 6, 1 + at)))
const series = (values: number[]) =>
  create(TrendSeriesSchema, { eventKind: 'signup', points: values.map((value, at) => ({ time: day(at), value })) })
const USUAL = { points: CLIMB.map((_, at) => ({ time: day(at), low: 80 + at, high: 120 + at })) }

const specOf = (aggregation = AggregationType.TOTAL, includeUsualRange = true) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'signup' }, aggregation }],
    includeUsualRange,
  })
const answer = (usualRange: MessageInitShape<typeof TrendsUsualRangeSchema> | undefined = USUAL) => ({
  case: 'trends' as const,
  value: create(TrendsResultSchema, { series: [series(CLIMB)], usualRange }),
})

// What the server sends where nothing was counted: no line, and still what is usual.
const NOTHING = { case: 'trends' as const, value: create(TrendsResultSchema, { usualRange: USUAL }) }
const ALL_DAYS = { from: new Date(Date.UTC(2026, 6, 1)), to: new Date(Date.UTC(2026, 6, 21) - 1) }

const renderTile = ({
  viewMode = LINE,
  visualization = {} as MessageInitShape<typeof VisualizationOptionsSchema>,
  spec = specOf(),
  tileSpec = undefined as InsightQuerySpec | undefined,
  result = answer(),
  granularity = Granularity.DAY,
  prior = undefined as number[] | undefined,
  range = undefined as TimeRange | undefined,
} = {}) =>
  render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode, visualization })}
        spec={spec}
        tileSpec={tileSpec ?? spec}
        result={result}
        granularity={granularity}
        timeZone="UTC"
        fillRange={range}
        compact
        comparePrior={!!prior}
        compare={prior && { label: 'vs prior', granularity, series: [series(prior)], fillRange: undefined }}
      />
    </Provider>,
  ).container
const bands = (tile: HTMLElement) => tile.querySelectorAll('g.chart-band').length
const lastBucket = (tile: HTMLElement) => tile.querySelector('aside')?.textContent

it.each([
  ['a line', LINE],
  ['an area', AREA],
])('is behind %s, in its hover and under it', (_, viewMode) => {
  const tile = renderTile({ viewMode })
  expect(bands(tile)).toBe(1)
  expect(lastBucket(tile)).toMatch(/signup203Usual99 to 139$/)
  expect(tile.textContent).toContain(SAID)
})

it('stands beside the previous period, a trend line and a target', () => {
  const visualization = { trendLine: true, goalLines: [{ value: 150, label: 'Target' }] }
  const tile = renderTile({ visualization, prior: CLIMB.toReversed() })
  expect(bands(tile)).toBe(1)
  expect(tile.querySelectorAll('.trend-lines line:not(.trend-halo)')).toHaveLength(1)
  expect(tile.querySelector('.goal-lines')?.textContent).toBe('Target · 150')
  expect(lastBucket(tile)).toMatch(/signup203.*vs prior106Usual99 to 139$/)
})

it.each([
  ['an average', { visualization: { rollingWindow: 7 } }],
  ['a running total', { visualization: { runningTotal: true } }],
  ['bars', { viewMode: BAR_GROUPED }],
  ['a line whose box was just unticked', { tileSpec: specOf(AggregationType.TOTAL, false) }],
  ['a line that never asked for one', { spec: specOf(AggregationType.TOTAL, false) }],
])('is left out of %s, without a word', (_, options) => {
  const tile = renderTile(options)
  expect(tile.textContent).toContain('signup')
  expect(bands(tile)).toBe(0)
  expect(tile.textContent).not.toMatch(/usual/i)
})

it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, string]>([
  ['an event', {}, 'signup'],
  ['any event', { events: [{ event: {}, combineKinds: true }] }, 'Any event'],
  ['sessions', { events: [], session: { metric: SessionMetric.SESSIONS, scope: {} } }, 'Sessions'],
  [
    'a formula',
    {
      events: ['signup', 'page_view'].map(kind => ({ event: { kind }, hidden: true })),
      formulas: [{ expression: 'A + B', name: 'Both' }],
    },
    'Both',
  ],
])('is over a line at zero for %s that has stopped', (_, asked, name) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'signup' } }],
    includeUsualRange: true,
    ...asked,
  })
  const tile = renderTile({ spec, result: NOTHING, range: ALL_DAYS })
  expect(bands(tile)).toBe(1)
  expect(lastBucket(tile)).toMatch(new RegExp(`${name}0Usual99 to 139$`))
  expect(tile.textContent).toContain(SAID)
})

it.each([
  ['bars', { viewMode: BAR_GROUPED }],
  ['a line whose box was just unticked', { tileSpec: specOf(AggregationType.TOTAL, false) }],
  ['a running total', { visualization: { runningTotal: true } }],
  ['a line with nothing usual', { result: { ...NOTHING, value: create(TrendsResultSchema, { usualRange: {} }) } }],
])('leaves a period without an event empty under %s', (_, options) => {
  expect(renderTile({ result: NOTHING, range: ALL_DAYS, ...options }).textContent).toBe(EMPTY)
})

// Visitors aren't added up from day to day, so the chart draws them as they are.
it('stays under a stored running total that the chart leaves out', () => {
  const tile = renderTile({
    spec: specOf(AggregationType.UNIQUE_USERS),
    visualization: { runningTotal: true },
  })
  expect(bands(tile)).toBe(1)
  expect(tile.textContent).toContain(SAID)
})

it.each([
  [
    'an older server',
    { result: { ...answer(), value: create(TrendsResultSchema, { series: [series(CLIMB)] }) } },
    /This server can't/,
  ],
  ['a board by month', { granularity: Granularity.MONTH }, /works by hour, day or week/],
])('says why there is none: %s', (_, options, said) => {
  const tile = renderTile(options)
  expect(bands(tile)).toBe(0)
  expect(tile.textContent).toMatch(said)
})

it.each([
  ['', answer()],
  [', for an event that has stopped too', NOTHING],
])('is on a public link%s', (_, result) => {
  const renderedTile = create(RenderedTileSchema, {
    tile: { content: { case: 'insight', value: { spec: specOf() } }, viewMode: LINE },
    outcome: { case: 'result', value: { result } },
  })
  const { container } = render(
    <Provider store={createStore()}>
      <SharedTileBody
        renderedTile={renderedTile}
        granularity={Granularity.UNSPECIFIED}
        timeZone="UTC"
        asked={ALL_DAYS}
      />
    </Provider>,
  )
  expect(bands(container)).toBe(1)
  expect(container.textContent).toContain(SAID)
})
