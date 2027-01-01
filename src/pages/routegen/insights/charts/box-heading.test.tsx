import { create } from '@bufbuild/protobuf'
import { fireEvent, render, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Granularity, NewAndLostResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { answerWith, periodFrom } from '@/test/new-and-lost-answers'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { LineChart } from './line-chart'
import { NewAndLostChart } from './new-and-lost-chart'

const size = vi.hoisted(() => ({ width: 560, height: 300 }))

// happy-dom reports the container as 0x0, at which a chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-21T12:00:00Z'))
  size.width = 560
})
afterEach(() => {
  vi.useRealTimers()
})

const WEEKS = ['2025-12-29', '2026-01-05', '2026-01-12', '2026-01-19'].map(day => `${day}T00:00:00Z`)
const weekly = {
  data: WEEKS.map((start, i) => ({ date: new Date(start), values: [10 + i] })),
  seriesNames: ['sign_up'],
  seriesColors: [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }],
  granularity: Granularity.WEEK,
  timeZone: 'UTC',
}
const people = create(
  NewAndLostResultSchema,
  answerWith(
    Granularity.WEEK,
    WEEKS.map(start => periodFrom(start, [5, 1, 20, 4])),
  ),
)

// The heading of the box over the first week, which ends in another year.
const headingOver = (chart: ReactElement) => {
  const { container } = render(<StaticChartPreviewProvider>{chart}</StaticChartPreviewProvider>)
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  const left = Number(plot.getAttribute('transform')?.match(/[\d.]+/)?.[0])
  fireEvent.mouseMove(plot, { clientX: left + 1, clientY: 150 })
  return waitFor(() => {
    const box = document.querySelector('[data-slot="tooltip-panel"]') as HTMLElement
    return within(box).getByText('Dec 29, 2025 – Jan 4')
  })
}

it.each([
  ['bars', <BarChart key="bars" {...weekly} />],
  ['a line', <LineChart key="line" {...weekly} />],
  ['an area', <AreaChart key="area" {...weekly} />],
  ['new and lost people', <NewAndLostChart key="people" result={people} name="" timeZone="UTC" />],
])('the box over %s names the whole week', async (_, chart) => {
  await expect(headingOver(chart)).resolves.toBeTruthy()
})

// As wide as its longer day and no narrower than the box, a week breaks where the box has no room for it. Otherwise it
// makes the box wider, and a dashboard tile would cut that off.
it.each([
  ['breaks between its two days in a chart that is just too narrow for it', 380, true],
  ['stays in one line in a wider chart', 560, false],
])('a week %s', async (_, width, breaks) => {
  size.width = width
  const heading = await headingOver(<BarChart {...weekly} />)
  expect(heading.classList.contains('w-min')).toBe(breaks)
  // Its dash can hang into the padding, without which the longest days, in Portuguese, would make the box wider.
  expect(heading.classList.contains('-mr-2.5')).toBe(breaks)
  expect(heading.classList).toContain('min-w-full')
  expect(heading.textContent?.split(' ')).toEqual(['Dec\u00a029,\u00a02025\u00a0–', 'Jan\u00a04'])
  // Chinese would break between any two letters.
  expect(heading.classList).toContain('break-keep')
})
