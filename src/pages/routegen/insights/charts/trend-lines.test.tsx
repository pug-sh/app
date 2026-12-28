import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { TODAYS_LINE } from '@/theme/style'
import type { Trend } from '../trend'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { CHART_MARGIN } from './common'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const color = (hex: string): SeriesColor => ({ line: hex, fill: hex, dot: hex })
const COLORS = [color('#4c8dff'), color('#e0568b')]
const day = (n: number) => new Date(Date.UTC(2026, 6, 1 + n))
const daily = (...values: number[][]): ChartPoint[] => values.map((row, i) => ({ date: day(i), values: row }))
const trend = (from: number, to: number, start: number, end: number): Trend => ({
  from: day(from),
  to: day(to),
  start,
  end,
  clear: true,
})

const draw = (
  Chart: typeof LineChart | typeof AreaChart | typeof BarChart,
  data: ChartPoint[],
  trends?: (Trend | undefined)[],
) => {
  const { container } = render(
    <Chart
      data={data}
      seriesNames={data[0].values.map((_, si) => `Series ${si}`)}
      seriesColors={COLORS}
      granularity={Granularity.DAY}
      timeZone="UTC"
      trends={trends}
    />,
  )
  const left = Number(
    container
      .querySelector('svg > g[transform^="translate("]')
      ?.getAttribute('transform')
      ?.match(/translate\(([\d.]+)/)?.[1],
  )
  const rows = Array.from(container.querySelectorAll('g.chart-grid line'), row => Number(row.getAttribute('y1')))
  const number = (line: Element, name: string) => Number(line.getAttribute(name))
  return {
    container,
    left,
    width: 800 - left - CHART_MARGIN.right,
    top: Math.min(...rows),
    bottom: Math.max(...rows),
    lines: Array.from(container.querySelectorAll('.trend-lines line:not(.trend-halo)'), line => ({
      stroke: line.getAttribute('stroke'),
      width: number(line, 'stroke-width'),
      x: [number(line, 'x1'), number(line, 'x2')],
      y: [number(line, 'y1'), number(line, 'y2')],
    })),
  }
}

it.each([
  ['line', LineChart],
  ['area', AreaChart],
])("draws each series' trend in its colour, to the last whole day, on a %s chart", (_, Chart) => {
  const { width, top, bottom, lines } = draw(Chart, daily([10, 40], [20, 30], [30, 20], [40, 10]), [
    trend(0, 2, 10, 30),
    trend(0, 2, 40, 20),
  ])
  expect(lines.map(line => line.stroke)).toEqual([expect.stringMatching(/^#4c8dff/), expect.stringMatching(/^#e0568b/)])
  for (const { x, width: thickness } of lines) {
    expect(thickness).toBeLessThan(TODAYS_LINE)
    expect(x[0]).toBe(0)
    expect(x[1]).toBeCloseTo((2 / 3) * width)
  }
  const height = (value: number) => bottom - (value / 40) * (bottom - top)
  expect(lines[0].y[0]).toBeCloseTo(height(10))
  expect(lines[0].y[1]).toBeCloseTo(height(30))
  expect(lines[1].y[0]).toBeCloseTo(height(40))
  expect(lines[1].y[1]).toBeCloseTo(height(20))
})

it('goes over the bars, from the middle of the first to the middle of the last', () => {
  const { container, width, lines } = draw(BarChart, daily([10], [20], [30], [40]), [trend(0, 3, 10, 40)])
  expect(lines[0].x[0]).toBeCloseTo((0.5 / 4) * width)
  expect(lines[0].x[1]).toBeCloseTo((3.5 / 4) * width)

  const [bar] = container.querySelectorAll('.series-bar')
  const drawn = container.querySelector('.trend-lines')
  expect(drawn && bar.compareDocumentPosition(drawn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // The bars have the line's colour, so it stands on the ground's.
  expect(drawn?.querySelectorAll('.trend-halo')).toHaveLength(1)
})

it.each([
  ['line', LineChart],
  ['area', AreaChart],
  ['bar', BarChart],
])('reaches as far up as the line on a %s chart, and gives its labels their room', (_, Chart) => {
  const { left, top, lines } = draw(Chart, daily([10], [20], [30]), [trend(0, 2, 10, 1_000_000)])
  expect(lines[0].y[1]).toBeGreaterThanOrEqual(top)
  expect(left).toBe(draw(Chart, daily([10], [20], [1_000_000])).left)
})

it('is cut at the axis where it would go under 0', () => {
  const { width, bottom, lines } = draw(LineChart, daily([0], [0], [30], [60]), [trend(0, 3, -20, 60)])
  expect(lines[0].x[0]).toBeCloseTo((20 / 80) * width)
  expect(lines[0].y[0]).toBe(bottom)
  expect(lines[0].x[1]).toBeCloseTo(width)

  const falling = draw(LineChart, daily([60], [30], [0], [0]), [trend(0, 3, 60, -20)])
  expect(falling.lines[0].x[1]).toBeCloseTo((60 / 80) * width)
  expect(falling.lines[0].y[1]).toBe(falling.bottom)
})

it('leaves out a series with no trend', () => {
  const { lines } = draw(LineChart, daily([10, 40], [20, 30], [30, 20]), [undefined, trend(0, 2, 40, 20)])
  expect(lines.map(line => line.stroke)).toEqual([expect.stringMatching(/^#e0568b/)])
  expect(draw(LineChart, daily([10], [20])).container.querySelector('.trend-lines')).toBeNull()
})
