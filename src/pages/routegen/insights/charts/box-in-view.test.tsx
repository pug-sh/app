import { fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { BarChart } from './bar-chart'

const BOX = 230
// A phone's page, and on it a tile of a dashboard that is as wide as it, or half as wide.
const PAGE = { left: 40, width: 390 }
const TILE = { left: 56, width: 358 }
const HALF = { left: 56, width: 171 }

const size = vi.hoisted(() => ({ width: 358, height: 280 }))
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

// happy-dom has no layout.
beforeEach(() => {
  vi.spyOn(window.HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(BOX)
  vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { left, width } = this.tagName === 'MAIN' ? PAGE : { left: TILE.left, width: size.width }
    return new DOMRect(left, 0, width, 280)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

const days = Array.from({ length: 7 }, (_, i) => ({ date: new Date(Date.UTC(2026, 6, 1 + i)), values: [30] }))

// Where the box is on the screen with the pointer over that day. A tile cuts what sticks out of it, as the page does.
const boxOver = async (index: number, tile?: typeof TILE) => {
  size.width = (tile ?? TILE).width
  const { container } = render(
    <main style={{ overflowX: 'clip' }}>
      <div style={tile && { overflowX: 'hidden' }}>
        <StaticChartPreviewProvider>
          <BarChart
            data={days}
            seriesNames={['A name as long as this']}
            seriesColors={[{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]}
            granularity={Granularity.DAY}
            timeZone="UTC"
          />
        </StaticChartPreviewProvider>
      </div>
    </main>,
  )
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  const margin = Number(/translate\(([\d.]+)/.exec(plot.getAttribute('transform') ?? '')?.[1])
  const bar = container.querySelectorAll('.series-bar rect')[index]
  const middle =
    margin + Number.parseFloat(bar.getAttribute('x') ?? '') + Number.parseFloat(bar.getAttribute('width') ?? '') / 2
  fireEvent.mouseMove(plot, { clientX: middle, clientY: 150 })
  const box = () => document.querySelector<HTMLElement>('[data-slot="tooltip-panel"]')
  // Until it is measured, it is where the pointer is.
  await waitFor(() => expect(Number.parseFloat(box()?.style.left ?? '')).not.toBeCloseTo(middle))
  const left = TILE.left + Number.parseFloat(box()?.style.left ?? '')
  return { left, right: left + BOX, pointer: TILE.left + middle }
}

it('keeps the box on the page where neither side of a bar has room for it', async () => {
  const { left } = await boxOver(3)
  expect(left).toBe(PAGE.left + 4)
})

it('keeps it in a tile, which would cut it', async () => {
  const { left } = await boxOver(3, TILE)
  expect(left).toBe(TILE.left + 4)
})

it('lets a tile that is narrower cut the names, and not the numbers to the right of them', async () => {
  const { right } = await boxOver(3, HALF)
  expect(right).toBe(HALF.left + HALF.width - 4)
})

it('has it over the date under the bars, which would hide the last lines of a long one', async () => {
  await boxOver(3)
  const layerOf = (part: string) => Number(/(?:^| )z-(\d+)/.exec(document.querySelector(part)?.className ?? '')?.[1])
  expect(layerOf('[data-date-pill]')).toBeLessThan(layerOf('[data-slot="tooltip-panel"]'))
})

it.each([
  ['in the chart', 6],
  ['on the page, if not in the chart', 4],
])('leaves it beside a bar that has room for it %s', async (_, index) => {
  const { left, right, pointer } = await boxOver(index)
  expect(right + 16).toBeCloseTo(pointer)
  expect(left < TILE.left).toBe(index === 4)
})
