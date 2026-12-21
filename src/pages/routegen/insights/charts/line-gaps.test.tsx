import { act, fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { AreaChart } from './area-chart'
import { LineChart } from './line-chart'

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

// A formula's division by zero, mid-window.
const DATA = [1, 2, Number.NaN, 3, 4].map((value, i) => ({
  date: new Date(Date.UTC(2026, 6, 13 + i)),
  values: [value],
}))

it.each([
  ['line', LineChart],
  ['area', AreaChart],
])('breaks a %s where a series has no value', async (_, Chart) => {
  const { container } = render(
    <Chart data={DATA} seriesNames={['Rate']} seriesColors={COLORS} granularity={Granularity.DAY} timeZone="UTC" />,
  )
  await act(() => new Promise(resolve => setTimeout(resolve, 1500)))
  const strokes = [...container.querySelectorAll('path')].filter(path => path.getAttribute('stroke') === COLORS[0].line)
  expect(strokes.some(path => (path.getAttribute('d')?.match(/M/g) ?? []).length === 2)).toBe(true)
})

it('puts no hover dot on a bucket with no value', async () => {
  const { container } = render(
    <LineChart data={DATA} seriesNames={['Rate']} seriesColors={COLORS} granularity={Granularity.DAY} timeZone="UTC" />,
  )
  await act(() => new Promise(resolve => setTimeout(resolve, 1500)))
  const dots = () => container.querySelector('[data-slot="tooltip-dots"] g')?.childElementCount ?? 0
  const hover = container.querySelector('g[style]') as SVGGElement
  // With no layout, clientX is the x on the plot: 400 is the middle bucket, the one with no value.
  for (const [clientX, expected] of [
    [400, 0],
    [700, 1],
  ] as const) {
    fireEvent.mouseMove(hover, { clientX, clientY: 150 })
    await act(() => new Promise(resolve => setTimeout(resolve, 300)))
    expect(dots()).toBe(expected)
  }
})
