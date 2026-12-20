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
const result = {
  case: 'trends' as const,
  value: create(TrendsResultSchema, {
    series: [
      create(TrendSeriesSchema, {
        eventKind: 'app_session',
        points: [
          create(DataPointSchema, { time: at(0), value: 0 }),
          create(DataPointSchema, { time: at(1), value: 1_000_000 }),
        ],
      }),
    ],
  }),
}

const renderTile = (viewMode: DashboardTileViewMode) =>
  render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={create(DashboardTileSchema, {
          viewMode,
          visualization: { yAxisFormat: VisualizationOptions_YAxisFormat.DURATION_MS },
        })}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'app_session' }, aggregation: AggregationType.SUM, aggregationProperty: 'ms' }],
        })}
        result={result}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  ).container

it('prints a duration tile the same on its axis, tooltip, legend, table, pie and KPI', () => {
  const line = renderTile(DashboardTileViewMode.LINE)
  const yLabels = Array.from(line.querySelectorAll('div.absolute.overflow-hidden span'), span => span.textContent)
  expect(yLabels).toContain(VALUE)
  expect(line.querySelector('aside')?.textContent).toContain(VALUE)
  expect(line.querySelector('p.tabular-nums')?.textContent).toBe(VALUE)

  const table = renderTile(DashboardTileViewMode.TABLE)
  expect(Array.from(table.querySelectorAll('td'), cell => cell.textContent)).toContain(VALUE)

  const pie = renderTile(DashboardTileViewMode.PIE)
  expect(pie.querySelector('[data-pie-active-label]')?.textContent).toBe(VALUE)
  expect(pie.querySelector('[data-pie-slice]')?.getAttribute('aria-label')).toContain(VALUE)

  expect(renderTile(DashboardTileViewMode.KPI).querySelector('.tabular-nums')?.textContent).toBe(VALUE)
})
