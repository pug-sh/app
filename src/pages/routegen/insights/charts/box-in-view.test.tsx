import { act, fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { BarChart } from './bar-chart'

const size = vi.hoisted(() => ({ width: 358, height: 280 }))
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const BOX = { width: 230, height: 180 }
const WINDOW = { width: 1280, height: 900 }
// A desktop's page beside the sidebar, and two tiles of a dashboard on it that are narrower than twice a box.
const DESKTOP = { left: 260, top: 0, width: 1020, height: 2000 }
const LEFT_TILE = { left: 280, top: 300, width: 343, height: 300 }
const RIGHT_TILE = { left: 640, top: 300, width: 343, height: 300 }
// A phone's page, with a tile as wide as it.
const PHONE = { left: 0, top: 0, width: 390, height: 2000 }
const PHONE_TILE = { left: 16, top: 300, width: 358, height: 300 }

const TILE = '[data-testid="tile"]'

type Place = typeof DESKTOP
const at = { page: DESKTOP, tile: LEFT_TILE, scrolledBy: 0 }
// As low in its tile as the numbers on top of it leave it.
const chartRect = () => ({ ...at.tile, top: at.tile.top + 150 - at.scrolledBy, height: 120 })

// happy-dom has no layout. What is placed right on the page stands where its own style puts it.
const rectOf = (element: Element): Place => {
  if (element.tagName === 'MAIN') return at.page
  if (element.matches(TILE)) return at.tile
  if (!(element instanceof HTMLElement) || element.parentElement?.tagName !== 'MAIN') return chartRect()
  const px = (value: string) => Number.parseFloat(value) || 0
  const { left, top, width, height } = element.style
  return { left: at.page.left + px(left), top: at.page.top + px(top), width: px(width), height: px(height) }
}

beforeEach(() => {
  Object.assign(at, { page: DESKTOP, tile: LEFT_TILE, scrolledBy: 0 })
  vi.stubGlobal('innerWidth', WINDOW.width)
  vi.stubGlobal('innerHeight', WINDOW.height)
  vi.spyOn(window.HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(BOX.width)
  vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(BOX.height)
  vi.spyOn(window.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { left, top, width, height } = rectOf(this)
    return new DOMRect(left, top, width, height)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const daysWith = (value: number) =>
  Array.from({ length: 7 }, (_, i) => ({ date: new Date(Date.UTC(2026, 6, 1 + i)), values: [value] }))
const chartWith = (value: number) => (
  <StaticChartPreviewProvider>
    <BarChart
      data={daysWith(value)}
      seriesNames={['A name as long as this']}
      seriesColors={[{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]}
      granularity={Granularity.DAY}
      timeZone="UTC"
    />
  </StaticChartPreviewProvider>
)
const chart = chartWith(30)

const inTile = (content: ReactNode) => (
  // Each axis by itself, since happy-dom doesn't split the two.
  <div data-testid="tile" style={{ overflowX: 'hidden', overflowY: 'hidden' }}>
    {content}
  </div>
)
// As the app's <main> is, and the shell of a shared dashboard.
const onPage = (content: ReactNode) => (
  <main style={{ overflowX: 'clip' }} data-pug-no-capture>
    {content}
  </main>
)

const box = () => document.querySelector<HTMLElement>('[data-slot="tooltip-panel"]')
const page = () => document.querySelector('main') as HTMLElement
const isIn = (selector: string) => !!box()?.closest(selector)

const plot = () => document.querySelector('svg > g[transform^="translate("]') as SVGGElement
const marginOfPlot = () => {
  const [left, top] =
    plot()
      .getAttribute('transform')
      ?.match(/[\d.]+/g)
      ?.map(Number) ?? []
  return { left, top }
}

// Where the box is on the screen, and the middle of the bar that the pointer is on.
const pointAt = async (index: number) => {
  const bar = document.querySelectorAll('.series-bar rect')[index]
  const middle =
    marginOfPlot().left +
    Number.parseFloat(bar.getAttribute('x') ?? '') +
    Number.parseFloat(bar.getAttribute('width') ?? '') / 2
  const { left, top } = chartRect()
  fireEvent.mouseMove(plot(), { clientX: left + middle, clientY: top + 60 })
  // Until it is measured, it is where the pointer is.
  await waitFor(() => expect(Number.parseFloat(box()?.style.left ?? '')).not.toBeCloseTo(middle))
  return { ...placeOfBox(), day: left + middle }
}
const placeOfBox = () => {
  const { left, top } = rectOf(box()?.parentElement as HTMLElement)
  const x = left + Number.parseFloat(box()?.style.left ?? '')
  const y = top + Number.parseFloat(box()?.style.top ?? '')
  return { left: x, right: x + BOX.width, top: y, bottom: y + BOX.height }
}

const boxOver = async (index: number, where: Partial<typeof at> = {}) => {
  Object.assign(at, where)
  size.width = at.tile.width
  const view = render(onPage(inTile(chart)))
  return { ...view, ...(await pointAt(index)) }
}

describe('the box on a page', () => {
  it('lies over its tile, which would cut it', async () => {
    const { bottom } = await boxOver(6)
    expect(isIn(TILE)).toBe(false)
    expect(bottom).toBeGreaterThan(at.tile.top + at.tile.height)
  })

  it('begins at the top of the plot, where the chart puts it', async () => {
    const { top } = await boxOver(6)
    expect(top).toBe(chartRect().top + marginOfPlot().top)
  })

  it('stays inside what our own analytics leave out', async () => {
    await boxOver(6)
    expect(box()?.closest('[data-pug-no-capture]')).toBe(page())
  })

  it('lies over all that is marked around its chart, not only the nearest', async () => {
    size.width = at.tile.width
    render(onPage(<section data-pug-no-capture>{inTile(chart)}</section>))
    await pointAt(6)
    expect(isIn('section')).toBe(false)
    expect(isIn('main')).toBe(true)
  })

  it('moves up where the window ends', async () => {
    vi.stubGlobal('innerHeight', 620)
    const { bottom } = await boxOver(6)
    expect(bottom).toBe(616)
  })

  // Another day can have a line more.
  it('is where it fits at once when it grows there, and never glides past the edge', async () => {
    const resized: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized.push(callback)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('innerHeight', 620)
    const { top } = await boxOver(6)
    vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(BOX.height + 28)
    act(() => resized.forEach(callback => callback()))
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame)
    expect(placeOfBox().top).toBe(top - 28)
  })

  it('keeps its head in a window lower than itself', async () => {
    vi.stubGlobal('innerHeight', 150)
    const { top } = await boxOver(6)
    expect(top).toBe(4)
  })

  it('takes the other side of its day, rather than lie on it', async () => {
    const { left, day } = await boxOver(3)
    expect(left).toBeCloseTo(day + 16)
  })

  it('keeps its side where the page has room for it beside the tile', async () => {
    const { left, right, day } = await boxOver(3, { tile: RIGHT_TILE })
    expect(right).toBeCloseTo(day - 16)
    expect(left).toBeLessThan(RIGHT_TILE.left)
  })

  it('stops at the left edge of a page that has no room on either side', async () => {
    vi.stubGlobal('innerWidth', PHONE.width)
    const { left } = await boxOver(3, { page: PHONE, tile: PHONE_TILE })
    expect(left).toBe(4)
  })

  it('has its names cut on a page narrower than itself, not the numbers to the right of them', async () => {
    vi.stubGlobal('innerWidth', 200)
    const { right } = await boxOver(3, { page: { ...PHONE, width: 200 }, tile: { ...PHONE_TILE, width: 171 } })
    expect(right).toBe(196)
  })

  it('stands at its chart again after that has moved in its tile', async () => {
    const before = await boxOver(6)
    at.scrolledBy = 40
    const after = await pointAt(5)
    expect(after.top).toBe(before.top - 40)
  })

  it('goes along with its chart, where a new answer moves that under a resting pointer', async () => {
    const { rerender, top } = await boxOver(6)
    at.scrolledBy = -40
    rerender(onPage(inTile(chartWith(60))))
    expect(placeOfBox().top).toBe(top + 40)
  })

  it('can be as wide as a share of its chart, and lets the pointer through', async () => {
    await boxOver(6)
    const around = box()?.parentElement as HTMLElement
    expect(rectOf(around)).toEqual(chartRect())
    expect(around.className).toContain('pointer-events-none')
  })

  it('is left out of a print, where it would hide the next tile', async () => {
    await boxOver(6)
    expect(box()?.parentElement?.className).toContain('print:hidden')
  })

  it('leaves nothing on the page when the pointer has gone', async () => {
    await boxOver(6)
    expect(page().children).toHaveLength(2)
    fireEvent.mouseLeave(plot())
    await waitFor(() => expect(page().children).toHaveLength(1))
    expect(box()).toBeNull()
  })

  it('leaves with its chart', async () => {
    const { rerender } = await boxOver(6)
    expect(page().children).toHaveLength(2)
    rerender(onPage(inTile(null)))
    expect(page().children).toHaveLength(1)
    expect(box()).toBeNull()
  })
})

// In a test or a preview of a chart nothing is marked, and the box stays in the chart.
describe('the box of a chart on its own', () => {
  it('ends inside a tile that cuts it', async () => {
    size.width = at.tile.width
    render(inTile(chart))
    const { left, bottom } = await pointAt(5)
    expect(isIn(TILE)).toBe(true)
    expect(left).toBeGreaterThanOrEqual(at.tile.left + 4)
    expect(bottom).toBe(at.tile.top + at.tile.height - 4)
  })
})

it('has the box over the date under the bars, which would hide the last lines of a long one', async () => {
  size.width = at.tile.width
  render(inTile(chart))
  await pointAt(6)
  const layerOf = (part: string) => Number(/(?:^| )z-(\d+)/.exec(document.querySelector(part)?.className ?? '')?.[1])
  expect(layerOf('[data-date-pill]')).toBeLessThan(layerOf('[data-slot="tooltip-panel"]'))
})
