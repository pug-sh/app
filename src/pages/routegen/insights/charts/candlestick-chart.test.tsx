import { act, fireEvent, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { size } from '@/test/annotations-rpc'
import {
  COLORS,
  centerOf,
  findChips,
  marker,
  may,
  NAMES,
  personNote,
  plotBox,
  plotOf,
  rangeNote,
  renderChart,
  trendsOf,
} from '@/test/note-charts'
import { CandlestickChart } from './candlestick-chart'
import { PartLinksProvider } from './part-links'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

// One for each of these days, counted from May 1, 2026.
const candles = (...days: number[]) => (
  <CandlestickChart
    data={days.map(day => {
      const date = new Date(Date.UTC(2026, 4, day))
      return { date, firstAt: date, lastAt: date, open: 10, high: 20, low: 10, close: 20 }
    })}
    seriesNames={NAMES.slice(0, 1)}
    seriesColors={COLORS}
    seriesParts={[{ events: [0] }]}
    granularity={Granularity.DAY}
    timeZone="UTC"
  />
)
// Where the first and the last of three candles stand, as parts of the plot: as far from its edges as if there were 22.
const FIRST = 1 / 44
const LAST = 43 / 44
const between = (a: number, b: number) => expect.closeTo((a + b) / 2, 3)
const placeOf = (container: HTMLElement, chip: HTMLElement) => {
  const { left, width } = plotBox(container)
  return (centerOf(chip).x - left) / width
}

it('has a note at the candle of its day, however late in the day', async () => {
  const { container } = await renderChart(
    OrgRole.VIEWER,
    [personNote('Late', '2026-05-02T20:00:00Z')],
    candles(1, 2, 3),
  )
  expect(placeOf(container, await marker(/^Late/))).toBeCloseTo(0.5, 2)
})

it('has a note from a day without a candle at that day, not at the candle before it', async () => {
  const note = personNote('Gap', '2026-05-05T09:00:00Z')
  const { container } = await renderChart(OrgRole.VIEWER, [note], candles(1, 2, 9), may(1, 10))
  expect(placeOf(container, await marker(/^Gap, May\s5/))).toBeCloseTo(0.5, 2)
})

it("covers whole candles with a range's band", async () => {
  const { container } = await renderChart(
    OrgRole.VIEWER,
    [rangeNote('Sale', '2026-05-02T09:00:00Z', '2026-05-03T09:00:00Z')],
    candles(1, 2, 3),
  )
  await findChips()
  const tint = container.querySelector('[data-note-band] path[fill-opacity]')
  const xs = [...(tint?.getAttribute('d') ?? '').matchAll(/(-?[\d.]+),-?[\d.]+/g)].map(([, x]) => Number(x))
  const { width } = plotBox(container)
  expect([Math.min(...xs) / width, Math.max(...xs) / width]).toEqual([between(FIRST, 0.5), 1])
})

it('picks a whole candle on a click, and offers what the other charts do', async () => {
  const range = may(1, 4)
  const chart = (
    <PartLinksProvider spec={trendsOf('page_view')} range={range}>
      {candles(1, 2, 3)}
    </PartLinksProvider>
  )
  const { container } = await renderChart(OrgRole.MEMBER, [], chart, range, { chartQuery: trendsOf('page_view') })
  // The candles take no pointer before they are all in.
  await act(() => new Promise(resolve => setTimeout(resolve, 400)))

  const { left, width } = plotBox(container)
  const at = { clientX: left + 0.55 * width }
  fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
  fireEvent.mouseDown(plotOf(container), at)
  fireEvent.mouseUp(plotOf(container), at)
  fireEvent.click(plotOf(container), at)
  const bar = screen.getByRole('group', { name: /^May\s2/ })
  const offers = within(bar).getAllByRole('button')
  expect(offers.map(button => button.textContent)).toEqual(expect.arrayContaining(['Why did this move?', 'Add note']))
  expect(within(bar).getByText('See events')).toBeTruthy()
  const band = container.querySelector('[data-drag-band] rect')
  const [x, covered] = ['x', 'width'].map(name => Number(band?.getAttribute(name)) / width)
  expect([x, x + covered]).toEqual([between(FIRST, 0.5), between(0.5, LAST)])
})

// A candle is as wide as its share of the days, so the days without one count too.
it('keeps candles side by side apart where most days have none', async () => {
  const { container } = await renderChart(OrgRole.VIEWER, undefined, candles(1, 2, 60))
  const bodies = [...container.querySelectorAll('.chart-candlesticks rect[rx]')].map(body => {
    const [x, width] = ['x', 'width'].map(name => Number(body.getAttribute(name)))
    return { left: x, right: x + width }
  })
  expect(bodies).toHaveLength(3)
  expect(bodies[0].right).toBeLessThan(bodies[1].left)
})
