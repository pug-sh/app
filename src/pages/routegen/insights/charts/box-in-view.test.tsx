import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { type ReactNode, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { TooltipBox } from '@/components/charts/tooltip/tooltip-box'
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
const START = { page: DESKTOP, tile: LEFT_TILE, scrolledBy: 0, box: BOX }
const at = { ...START }
// As low in its tile as the numbers on top of it leave it.
const chartRect = () => ({ ...at.tile, top: at.tile.top + 150 - at.scrolledBy, height: at.tile.height - 180 })

// happy-dom has no layout. What is placed right on the page stands where its own style puts it.
const rectOf = (element: Element): Place => {
  if (element.tagName === 'MAIN') return at.page
  if (element.matches(TILE)) return at.tile
  if (!(element instanceof HTMLElement) || element.parentElement?.tagName !== 'MAIN') return chartRect()
  const px = (value: string) => Number.parseFloat(value) || 0
  const { left, top, width, height } = element.style
  return { left: at.page.left + px(left), top: at.page.top + px(top), width: px(width), height: px(height) }
}

const resized = new Set<() => void>()
// Another day or part can have a line more, or a longer one.
const growTo = (box: Partial<typeof BOX>) => {
  at.box = { ...at.box, ...box }
  act(() => resized.forEach(report => report()))
}

beforeEach(() => {
  Object.assign(at, START)
  resized.clear()
  vi.stubGlobal('innerWidth', WINDOW.width)
  vi.stubGlobal('innerHeight', WINDOW.height)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly report: () => void) {}
      observe() {
        resized.add(this.report)
      }
      unobserve() {}
      disconnect() {
        resized.delete(this.report)
      }
    },
  )
  vi.spyOn(window.HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => at.box.width)
  vi.spyOn(window.HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => at.box.height)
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
  // It comes with the next frame, and is still the one of another day before. Until it is measured, it is where the
  // pointer is.
  await waitFor(() => {
    expect(box()?.textContent).toMatch(new RegExp(`Jul\\s${index + 1}`))
    expect(Number.parseFloat(box()?.style.left ?? '')).not.toBeCloseTo(middle)
  })
  return { ...placeOfBox(), day: left + middle }
}
const placeOfBox = () => {
  const { left, top } = rectOf(box()?.parentElement as HTMLElement)
  const x = left + Number.parseFloat(box()?.style.left ?? '')
  const y = top + Number.parseFloat(box()?.style.top ?? '')
  return { left: x, right: x + at.box.width, top: y, bottom: y + at.box.height }
}

const nextFrame = () => new Promise(requestAnimationFrame)
// Every place it is drawn at, until it has rested for six looks in a row: one place where it doesn't glide.
const wayOf = async (side: keyof ReturnType<typeof placeOfBox>) => {
  await nextFrame()
  const way = [placeOfBox()[side]]
  for (let rested = 0; rested < 6; ) {
    await new Promise(resolve => setTimeout(resolve, 10))
    await nextFrame()
    const place = placeOfBox()[side]
    rested = place === way.at(-1) ? rested + 1 : 0
    if (rested === 0) way.push(place)
  }
  return way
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

  it('is where it fits at once when it grows there, or has a line less again', async () => {
    vi.stubGlobal('innerHeight', 620)
    const { top } = await boxOver(6)
    growTo({ height: BOX.height + 28 })
    expect(await wayOf('top')).toEqual([top - 28])
    growTo({ height: BOX.height })
    expect(await wayOf('top')).toEqual([top])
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

  // Each from a place where that edge holds the box already, and on by 40 px.
  it.each([
    { edge: 'lower', from: { scrolledBy: -270 }, to: { scrolledBy: -310 }, side: 'bottom', stays: 896 },
    { edge: 'upper', from: { scrolledBy: 500 }, to: { scrolledBy: 540 }, side: 'top', stays: 4 },
    {
      edge: 'left',
      from: { page: PHONE, tile: PHONE_TILE },
      to: { tile: { ...PHONE_TILE, left: -24 } },
      side: 'left',
      stays: 4,
    },
    {
      edge: 'right',
      from: { tile: { ...RIGHT_TILE, left: 1000 } },
      to: { tile: { ...RIGHT_TILE, left: 1040 } },
      side: 'right',
      stays: 1276,
    },
  ] as const)('stays in view at the $edge edge, where a new answer moves its chart on', async edge => {
    const { rerender, ...before } = await boxOver(edge.edge === 'right' ? 0 : 3, edge.from)
    expect(before[edge.side]).toBe(edge.stays)
    Object.assign(at, edge.to)
    rerender(onPage(inTile(chartWith(60))))
    expect(await wayOf(edge.side)).toEqual([edge.stays])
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

// As the user flow, the sunburst and the treemap have it.
describe('the box beside the pointer, without a top of its own', () => {
  const TALL_TILE = { ...RIGHT_TILE, top: 0, height: 880 }
  const Follower = ({ x, y }: { x: number; y: number }) => {
    const chart = useRef<HTMLDivElement>(null)
    return (
      <div ref={chart}>
        <TooltipBox
          containerRef={chart}
          containerWidth={at.tile.width}
          containerHeight={chartRect().height}
          // Stiffer than ours, so that it rests sooner.
          springConfig={{ stiffness: 900, damping: 60 }}
          x={x}
          y={y}
          visible
        >
          {null}
        </TooltipBox>
      </div>
    )
  }
  const follow = (x: number, y: number) => onPage(inTile(<Follower x={x} y={y} />))
  const boxAt = async (x: number, y: number, where: Partial<typeof at> = {}) => {
    Object.assign(at, { tile: TALL_TILE }, where)
    const view = render(follow(x, y))
    await nextFrame()
    return { ...view, ...placeOfBox() }
  }

  it('glides after the pointer', async () => {
    const { rerender, top } = await boxAt(300, 200)
    rerender(follow(300, 300))
    const way = await wayOf('top')
    expect(way.length).toBeGreaterThan(3)
    expect(way.at(-1)).toBe(top + 100)
  })

  it('glides after it down to the edge of the window too, and not past that', async () => {
    vi.stubGlobal('innerHeight', 700)
    const { rerender } = await boxAt(300, 200)
    rerender(follow(300, 600))
    const way = await wayOf('bottom')
    expect(way.length).toBeGreaterThan(3)
    expect(Math.max(...way)).toBe(696)
    expect(way.at(-1)).toBe(696)
  })

  it('is where it fits at once when it grows at the edge of the window', async () => {
    vi.stubGlobal('innerHeight', 700)
    const { bottom } = await boxAt(300, 600)
    expect(bottom).toBe(696)
    growTo({ height: BOX.height + 28 })
    expect(await wayOf('bottom')).toEqual([696])
  })

  it('stays in view where it grows while it follows the pointer, and glides on from there', async () => {
    vi.stubGlobal('innerHeight', 700)
    const { rerender, bottom } = await boxAt(300, 500)
    expect(bottom).toBe(696)
    rerender(follow(300, 300))
    growTo({ height: BOX.height + 90 })
    const way = await wayOf('bottom')
    expect(way.length).toBeGreaterThan(3)
    expect(Math.max(...way)).toBeLessThanOrEqual(696)
    expect(way.at(-1)).toBe(chartRect().top + 300 + at.box.height / 2)
  })

  it('stays in view at the right edge of the page, where it grows and takes the other side', async () => {
    const page = { ...DESKTOP, width: TALL_TILE.left + TALL_TILE.width + 8 - DESKTOP.left }
    const { left, right } = await boxAt(90, 200, { page })
    expect(left).toBe(TALL_TILE.left + 90 + 16)
    expect(right).toBeLessThan(987)
    growTo({ width: BOX.width + 70 })
    const way = await wayOf('right')
    expect(way.length).toBeGreaterThan(3)
    expect(Math.max(...way)).toBeLessThanOrEqual(987)
    expect(way.at(-1)).toBe(TALL_TILE.left + 90 - 16)
  })

  it('has its numbers in view at once where it grows on a page narrower than itself', async () => {
    vi.stubGlobal('innerWidth', 200)
    const { right } = await boxAt(100, 200, {
      page: { ...PHONE, width: 200 },
      tile: { ...PHONE_TILE, width: 171, height: 880 },
    })
    expect(right).toBe(196)
    growTo({ width: BOX.width + 40 })
    expect(await wayOf('right')).toEqual([196])
  })

  it('stays at the edge of the window at once where its chart moves on', async () => {
    vi.stubGlobal('innerHeight', 700)
    const { rerender } = await boxAt(300, 600)
    at.scrolledBy = -40
    rerender(follow(300, 600))
    expect(await wayOf('bottom')).toEqual([696])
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
