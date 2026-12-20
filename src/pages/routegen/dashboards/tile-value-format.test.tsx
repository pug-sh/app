import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TrendSeriesSchema,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// Upstream mounts the box only on a hover once the reveal settles. Ours draws what goes in it, so draw that for the last
// bucket.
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

// 1,000,000ms is a round tick on a plot that peaks there, so the axis prints it too.
const VALUE = '16m 40s'

const at = (hour: number) => timestampFromDate(new Date(Date.UTC(2026, 6, 20, hour)))
const peaking = (peak: number) => ({
  case: 'trends' as const,
  value: create(TrendsResultSchema, {
    series: [
      create(TrendSeriesSchema, {
        eventKind: 'app_session',
        points: [
          create(DataPointSchema, { time: at(0), value: 0 }),
          create(DataPointSchema, { time: at(1), value: peak }),
        ],
      }),
    ],
  }),
})

const renderTile = (
  viewMode: DashboardTileViewMode,
  yAxisFormat = VisualizationOptions_YAxisFormat.DURATION_MS,
  peak = 1_000_000,
  options: { decimals?: number; prefix?: string; suffix?: string } = {},
) =>
  render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode, visualization: { yAxisFormat, ...options } })}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'app_session' }, aggregation: AggregationType.SUM, aggregationProperty: 'ms' }],
        })}
        result={peaking(peak)}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  ).container

const yLabels = (tile: HTMLElement) =>
  Array.from(tile.querySelectorAll('div.absolute.overflow-hidden span'), span => span.textContent)
const cells = (tile: HTMLElement) => Array.from(tile.querySelectorAll('td'), cell => cell.textContent)

it.each([
  ['line', DashboardTileViewMode.LINE],
  ['area', DashboardTileViewMode.AREA],
  ['bar', DashboardTileViewMode.BAR_GROUPED],
])("prints a duration the same on the %s chart's axis, tooltip and legend", (_, viewMode) => {
  const chart = renderTile(viewMode)
  expect(yLabels(chart)).toContain(VALUE)
  expect(chart.querySelector('aside')?.textContent).toContain(VALUE)
  expect(chart.querySelector('p.tabular-nums')?.textContent).toBe(VALUE)
})

it('prints a duration the same in a table, a pie and a KPI', () => {
  expect(cells(renderTile(DashboardTileViewMode.TABLE))).toContain(VALUE)

  const pie = renderTile(DashboardTileViewMode.PIE)
  expect(pie.querySelector('[data-pie-active-label]')?.textContent).toBe(VALUE)
  expect(pie.querySelector('[data-pie-slice]')?.getAttribute('aria-label')).toContain(VALUE)

  expect(renderTile(DashboardTileViewMode.KPI).querySelector('.tabular-nums')?.textContent).toBe(VALUE)
})

it("shortens Plain only in the legend and the pie's centre", () => {
  const plain = VisualizationOptions_YAxisFormat.UNSPECIFIED
  const line = renderTile(DashboardTileViewMode.LINE, plain, 27_412)
  expect(line.querySelector('p.tabular-nums')?.textContent).toBe('27.4K')
  expect(line.querySelector('aside')?.textContent).toContain('27,412')

  expect(cells(renderTile(DashboardTileViewMode.TABLE, plain, 27_412))).toContain('27,412')

  const pie = renderTile(DashboardTileViewMode.PIE, plain, 27_412)
  expect(pie.querySelector('[data-pie-active-label]')?.textContent).toBe('27.4K')
  expect(pie.querySelector('[data-pie-slice]')?.getAttribute('aria-label')).toContain('27,412')

  expect(renderTile(DashboardTileViewMode.KPI, plain, 27_412).querySelector('.tabular-nums')?.textContent).toBe(
    '27,412',
  )
})

it("prints a tile's decimals and suffix on its chart, table and KPI", () => {
  const options = { decimals: 2, suffix: ' users' }
  const number = VisualizationOptions_YAxisFormat.NUMBER
  const line = renderTile(DashboardTileViewMode.LINE, number, 27_412.5, options)
  expect(line.querySelector('p.tabular-nums')?.textContent).toBe('27,412.50 users')
  expect(line.querySelector('aside')?.textContent).toContain('27,412.50 users')
  const labels = yLabels(line)
  expect(labels.length).toBeGreaterThan(0)
  expect(labels.every(label => label?.endsWith('.00 users'))).toBe(true)

  expect(cells(renderTile(DashboardTileViewMode.TABLE, number, 27_412.5, options))).toContain('27,412.50 users')
  const kpi = renderTile(DashboardTileViewMode.KPI, number, 27_412.5, options)
  expect(kpi.querySelector('.tabular-nums')?.textContent).toBe('27,412.50 users')
})
