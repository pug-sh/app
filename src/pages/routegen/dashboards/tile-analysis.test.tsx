import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TrendSeriesSchema,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'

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

const series = (values: number[], breakdown: Record<string, string> = {}) =>
  create(TrendSeriesSchema, {
    eventKind: 'signup',
    breakdown,
    points: values.map((value, i) => ({ time: timestampFromDate(new Date(Date.UTC(2026, 6, 1 + i))), value })),
  })

const renderTile = (
  viewMode: DashboardTileViewMode,
  visualization: MessageInitShape<typeof VisualizationOptionsSchema>,
  {
    rows = [series([10, 20, 30])],
    aggregation = AggregationType.TOTAL,
    prior = undefined as number[] | undefined,
  } = {},
) => {
  const split = rows.length > 1
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode, visualization })}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'signup' }, aggregation }],
          breakdowns: split ? [{ property: '$os' }] : [],
        })}
        result={{ case: 'trends', value: create(TrendsResultSchema, { series: rows }) }}
        granularity={Granularity.DAY}
        timeZone="UTC"
        compact
        comparePrior={!!prior}
        compare={
          prior && { label: 'vs prior', granularity: Granularity.DAY, series: [series(prior)], fillRange: undefined }
        }
      />
    </Provider>,
  )
  return container
}
const { LINE, BAR_STACKED, TABLE, KPI } = DashboardTileViewMode
const lastBucket = (tile: HTMLElement) => tile.querySelector('aside')?.textContent

it('averages the previous period as it does this one', () => {
  const plain = renderTile(LINE, {}, { prior: [2, 4, 6] })
  expect(lastBucket(plain)).toMatch(/signup30.*vs prior6$/)
  const averaged = renderTile(LINE, { rollingWindow: 2 }, { prior: [2, 4, 6] })
  expect(lastBucket(averaged)).toMatch(/signup25.*vs prior5$/)
})

it('runs up a total of a count, and draws unique users as they are', () => {
  expect(lastBucket(renderTile(LINE, { runningTotal: true }))).toMatch(/signup60$/)
  const users = renderTile(LINE, { runningTotal: true }, { aggregation: AggregationType.UNIQUE_USERS })
  expect(lastBucket(users)).toMatch(/signup30$/)
  expect(users.textContent).not.toContain('Running total')
})

it("prints each split's share of a percent stack, and a goal in percent", () => {
  const rows = [series([1, 1], { $os: 'iOS' }), series([1, 3], { $os: 'Android' })]
  const goalLines = [{ value: 0.5, label: 'Target' }]
  const tile = renderTile(BAR_STACKED, { percentStack: true, goalLines }, { rows })
  expect(lastBucket(tile)).toMatch(/iOS25%Android75%$/)
  expect(tile.querySelector('.goal-lines')?.textContent).toBe('Target · 50%')
})

it.each([
  ['line', LINE],
  ['area', DashboardTileViewMode.AREA],
  ['bar', DashboardTileViewMode.BAR_GROUPED],
])('draws a goal on a %s tile, and keeps it out of its tooltip', (_, viewMode) => {
  const tile = renderTile(viewMode, { goalLines: [{ value: 40, label: 'Target' }] })
  expect(tile.querySelector('.goal-lines')?.textContent).toBe('Target · 40')
  expect(lastBucket(tile)).toBe(lastBucket(renderTile(viewMode, {})))
})

it('lists the averages in a table that scrolls within its tile', () => {
  const tile = renderTile(TABLE, { rollingWindow: 2 }, { rows: [series([10, 21, 32.5])] })
  const cells = Array.from(tile.querySelectorAll('td.tabular-nums'), cell => cell.textContent)
  expect(cells).toEqual(['10.00', '15.50', '26.75'])
  expect(tile.querySelector('table')?.parentElement?.className).toContain('max-h-[calc(100%-1rem)]')
})

it("leaves a KPI's figure alone", () => {
  const analysis = { rollingWindow: 2, goalLines: [{ value: 5 }] }
  expect(renderTile(KPI, analysis).textContent).toBe(renderTile(KPI, {}).textContent)
})

const { AREA, BAR_GROUPED, PIE } = DashboardTileViewMode

it('the legend and a pie add up the buckets, not their averages', () => {
  const legend = (visualization = {}) => renderTile(LINE, visualization).querySelector('.tabular-nums')?.textContent
  expect(legend()).toBe('60')
  expect(legend({ rollingWindow: 2 })).toBe('60')
  expect(renderTile(PIE, { rollingWindow: 2 }).textContent).toBe(renderTile(PIE, {}).textContent)
  expect(renderTile(PIE, {}).textContent).toContain('60')
})

it('grouped bars keep their counts under a stored percent stack', () => {
  const rows = [series([1, 1], { $os: 'iOS' }), series([1, 3], { $os: 'Android' })]
  expect(lastBucket(renderTile(BAR_GROUPED, { percentStack: true }, { rows }))).toMatch(/iOS1Android3$/)
})

it.each([
  ['line', LINE],
  ['area', AREA],
  ['bar', BAR_GROUPED],
])("a goal on a %s tile prints in the tile's format", (_, viewMode) => {
  const tile = renderTile(viewMode, {
    yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD,
    goalLines: [{ value: 40, label: 'Target' }],
  })
  expect(tile.querySelector('.goal-lines')?.textContent).toBe('Target · $40.00')
})

const STORE = createStore()
const SPEC = create(InsightQuerySpecSchema, {
  insightType: InsightType.TRENDS,
  events: [{ event: { kind: 'signup' }, aggregation: AggregationType.TOTAL }],
})
const RESULT = { case: 'trends' as const, value: create(TrendsResultSchema, { series: [series([10, 20, 30])] }) }
const COMPARE = { label: 'vs prior', granularity: Granularity.DAY, series: [series([2, 4, 6])], fillRange: undefined }
const live = (viewMode: DashboardTileViewMode, visualization: MessageInitShape<typeof VisualizationOptionsSchema>) => (
  <Provider store={STORE}>
    <StaticChartPreviewProvider>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode, visualization })}
        spec={SPEC}
        result={RESULT}
        granularity={Granularity.DAY}
        timeZone="UTC"
        compact
        comparePrior
        compare={COMPARE}
      />
    </StaticChartPreviewProvider>
  </Provider>
)

it('picking an option redraws the chart it has', () => {
  const { container, rerender } = render(live(LINE, {}))
  expect(lastBucket(container)).toMatch(/signup30.*vs prior6$/)
  rerender(live(LINE, { rollingWindow: 2 }))
  expect(lastBucket(container)).toMatch(/signup25.*vs prior5$/)
  rerender(live(LINE, { runningTotal: true }))
  expect(lastBucket(container)).toMatch(/signup60.*vs prior12$/)
})

it('an option picked on the answer it has redraws the shares and the goal', () => {
  const rows = create(TrendsResultSchema, {
    series: [series([1, 1], { $os: 'iOS' }), series([1, 3], { $os: 'Android' })],
  })
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'signup' }, aggregation: AggregationType.TOTAL }],
    breakdowns: [{ property: '$os' }],
  })
  const result = { case: 'trends' as const, value: rows }
  const tile = (visualization: MessageInitShape<typeof VisualizationOptionsSchema>) => (
    <Provider store={STORE}>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode: BAR_STACKED, visualization })}
        spec={spec}
        result={result}
        granularity={Granularity.DAY}
        timeZone="UTC"
        compact
      />
    </Provider>
  )
  const { container, rerender } = render(tile({ goalLines: [{ value: 0.5, label: '' }] }))
  expect(lastBucket(container)).toMatch(/iOS1Android3$/)
  rerender(tile({ percentStack: true, goalLines: [{ value: 0.5, label: '' }] }))
  expect(lastBucket(container)).toMatch(/iOS25%Android75%$/)
  expect(container.querySelector('.goal-lines')?.textContent).toBe('50%')
  rerender(tile({ percentStack: true, goalLines: [{ value: 0.5, label: 'Half' }] }))
  expect(container.querySelector('.goal-lines')?.textContent).toBe('Half · 50%')
})

it.each([
  ['line', LINE],
  ['area', AREA],
  ['grouped bars', BAR_GROUPED],
  ['stacked bars', BAR_STACKED],
])('draws the averages as %s', (_, viewMode) => {
  expect(lastBucket(renderTile(viewMode, { rollingWindow: 2 }))).toMatch(/signup25$/)
})
