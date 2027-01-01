import { create } from '@bufbuild/protobuf'
import { fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Granularity, NewAndLostResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { answerWith, periodFrom } from '@/test/new-and-lost-answers'
import { BarChart } from './bar-chart'
import { LineChart } from './line-chart'
import { NewAndLostChart } from './new-and-lost-chart'

// happy-dom reports the container as 0x0, at which a chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 420, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

// From December to December.
const MONTHS = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2025, 11 + i)))
const LINE = '#4c8dff'

const chartOf = (count: number) => {
  const seriesNames = Array.from({ length: count }, (_, i) => `Plan ${i}`)
  return {
    data: MONTHS.map((date, i) => ({ date, values: seriesNames.map(() => 10 + i) })),
    seriesNames,
    seriesColors: seriesNames.map(() => ({ line: LINE, fill: '#4c8dff1a', dot: LINE })),
    granularity: Granularity.MONTH,
    timeZone: 'UTC',
  }
}
const newAndLost = create(
  NewAndLostResultSchema,
  answerWith(
    Granularity.MONTH,
    MONTHS.map(month => periodFrom(month.toISOString(), [5, 1, 20, 4])),
  ),
)

// At rest, since bars grow from nothing and a line is wiped in.
const draw = (chart: ReactElement) => render(<StaticChartPreviewProvider>{chart}</StaticChartPreviewProvider>).container

// The bars of the first series, from left to right, in px.
const barsIn = (container: HTMLElement) =>
  Array.from(container.querySelector('.series-bar')?.querySelectorAll('rect') ?? [], rect => {
    const [left, width] = ['x', 'width'].map(name => Number.parseFloat(rect.getAttribute(name) ?? ''))
    return { left, right: left + width }
  })

// All bars are as wide, so the same way from one to the next leaves the same room between them.
it.each([
  ['bars of one series', <BarChart key="one" {...chartOf(1)} />],
  ['stacks', <BarChart key="stack" {...chartOf(3)} stacked />],
  ['bars side by side', <BarChart key="beside" {...chartOf(3)} />],
  ['new and lost people', <NewAndLostChart key="people" result={newAndLost} name="" timeZone="UTC" />],
])('%s stand as far apart from February to March as in the rest of the year', (_, chart) => {
  const bars = barsIn(draw(chart))
  expect(bars).toHaveLength(13)
  const steps = bars.slice(1).map(({ left }, i) => left - bars[i].left)
  for (const step of steps) expect(step).toBeCloseTo(steps[0])
})

it('a line keeps its points at their dates', () => {
  const container = draw(<LineChart {...chartOf(1)} />)
  const curve = container.querySelector(`path[stroke="${LINE}"]`)?.getAttribute('d') ?? ''
  // Each piece of the curve ends in its point.
  const xs = curve
    .split(/[MLC]/)
    .slice(1)
    .map(piece => Number(piece.split(',').at(-2)))
  expect(xs).toHaveLength(13)
  const [, january, february, march] = xs
  expect((march - february) / (february - january)).toBeCloseTo(28 / 31)
})

it('the pointer gets the bar that is nearest, and the box over it names the month', async () => {
  const container = draw(<BarChart {...chartOf(1)} />)
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  const edge = Number(plot.getAttribute('transform')?.match(/[\d.]+/)?.[0])
  const [, , february, march] = barsIn(container)
  const halfway = edge + (february.right + march.left) / 2
  const box = () => document.querySelector('[data-slot="tooltip-panel"]')?.textContent

  fireEvent.mouseMove(plot, { clientX: halfway - 1, clientY: 150 })
  await waitFor(() => expect(box()).toMatch(/^February/))
  fireEvent.mouseMove(plot, { clientX: halfway + 1, clientY: 150 })
  await waitFor(() => expect(box()).toMatch(/^March/))
})
