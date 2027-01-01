import { fireEvent, render, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { BarChart } from './bar-chart'

// happy-dom reports the container as 0x0, at which a chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 600, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const NAMES = ['Free', 'Basic', 'Pro']
const LINE = '#4c8dff'
const days = Array.from({ length: 7 }, (_, i) => ({ date: new Date(Date.UTC(2026, 6, 1 + i)), values: [30, 20, 10] }))

// Upstream places a dot by its series' own number, as if each stood on the ground. In a stack only the lowest does.
it.each<[string, Partial<ComponentProps<typeof BarChart>>, number]>([
  ['none on a stack', { stacked: true }, 0],
  ['none on a stack of shares', { stacked: true, percentStack: true }, 0],
  ['one on each of the bars side by side', {}, NAMES.length],
])('the pointer puts %s', async (_, kind, dots) => {
  const { container } = render(
    <StaticChartPreviewProvider>
      <BarChart
        data={days}
        seriesNames={NAMES}
        seriesColors={NAMES.map(() => ({ line: LINE, fill: '#4c8dff1a', dot: LINE }))}
        granularity={Granularity.DAY}
        timeZone="UTC"
        {...kind}
      />
    </StaticChartPreviewProvider>,
  )
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  fireEvent.mouseMove(plot, { clientX: 300, clientY: 150 })
  // The box is there, so the pointer is on a day.
  await waitFor(() => expect(document.querySelector('[data-slot="tooltip-panel"]')?.textContent).toContain('Basic'))
  expect(container.querySelector('[data-slot="tooltip-dots"] g')?.childElementCount ?? 0).toBe(dots)
})
