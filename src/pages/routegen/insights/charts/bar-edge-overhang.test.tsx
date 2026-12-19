import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { BarChart } from './bar-chart'
import { CHART_MARGIN } from './common'
import type { ChartPoint } from './types'

// happy-dom reports the container as 0x0, and an unsized chart renders no bars at all,
// so every assertion below would pass vacuously.
const WIDTH = 720
const HEIGHT = 300

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: WIDTH, height: HEIGHT }),
}))

const NAMES = ['macOS', 'Windows', 'Linux']
const COLORS: SeriesColor[] = NAMES.map(() => ({ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }))

const daily = (count: number): ChartPoint[] =>
  Array.from({ length: count }, (_, i) => ({
    date: new Date(Date.UTC(2026, 6, 16 + i)),
    values: [10 + i, 6, 3],
  }))

// The left margin is sized to the y labels, so the plot's width is read off the rendered plot group.
const innerWidth = (container: HTMLElement) => {
  const transform = container.querySelector('svg > g[transform^="translate("]')?.getAttribute('transform')
  return WIDTH - Number(transform?.match(/translate\(([\d.]+)/)?.[1]) - CHART_MARGIN.right
}

// Bars carry an x/width pair and a real width. Excluded by that: the chart's backdrops
// and grid, which span the full plot, and the series reveal clip, which is a zero-width
// rect deliberately inset to a negative x by half a bar so bars are not clipped in half.
const barRects = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('rect'))
    .map(r => ({ x: Number(r.getAttribute('x')), width: Number.parseFloat(r.getAttribute('width') ?? '') }))
    .filter(r => Number.isFinite(r.x) && r.width > 0 && r.width < innerWidth(container))

// The x-scale spans the first bucket to the last across the plot, so the edge buckets would sit on its edges with half
// of each bar outside it: over the y labels on the left, clipped by the SVG on the right. Upstream insets the scale by
// half a bucket when a chart has bars (barEdgeInset), putting bucket i at (i + 0.5)/n of the width. Turn that off and
// the 5-bucket case alone puts a bar at x=-73.
describe('bar chart edge overhang', () => {
  // Fewer buckets mean a wider slot, so the overhang grows as the data thins. Not one bucket: a lone bucket lands
  // centred, inset or not.
  for (const count of [2, 5, 30]) {
    it(`keeps every bar inside the plot at ${count} bucket(s)`, () => {
      const { container } = render(
        <BarChart
          data={daily(count)}
          seriesNames={NAMES}
          seriesColors={COLORS}
          granularity={Granularity.DAY}
          timeZone="UTC"
          stacked
        />,
      )

      const bars = barRects(container)
      expect(bars.length).toBeGreaterThan(0)

      for (const bar of bars) {
        expect(bar.x).toBeGreaterThanOrEqual(0)
        expect(bar.x + bar.width).toBeLessThanOrEqual(innerWidth(container))
      }
    })
  }

  // Upstream sizes a bar to its bucket's slot, which for a lone bucket is most of the plot.
  it('draws a lone bucket as a column, not a slab', () => {
    const { container } = render(
      <BarChart
        data={daily(1)}
        seriesNames={NAMES}
        seriesColors={COLORS}
        granularity={Granularity.DAY}
        timeZone="UTC"
        stacked
      />,
    )

    const bars = barRects(container)
    expect(bars.length).toBeGreaterThan(0)
    for (const bar of bars) expect(bar.width).toBeLessThan(innerWidth(container) / 4)
  })
})
