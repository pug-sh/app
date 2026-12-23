import { act, render, renderHook, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { themeContrastAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AreaChart } from './area-chart'
import { type ChartBand, useVendoredChartPrep } from './common'
import type { ChartPoint } from './types'

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

const hourly = (...values: number[]): ChartPoint[] =>
  values.map((value, i) => ({ date: new Date(Date.UTC(2026, 6, 19, i)), values: [value] }))

// The line peaks at 3 and the band at 52, so the axis shows whether the band was counted.
const DATA = hourly(1, 2, 3)
const BAND: ChartBand = {
  label: 'Usual',
  ranges: [
    { low: 28, high: 41 },
    { low: 30, high: 44 },
    { low: 33, high: 52 },
  ],
}

const COMPARISON = {
  label: 'vs prior day',
  values: [4, 5, 6],
  color: { line: '#4c8dff99', fill: '#4c8dff1a', dot: '#4c8dff99' },
}

const chart = (band?: ChartBand, data = DATA, takesBand = false) => (
  <AreaChart
    data={data}
    seriesNames={['Visitors']}
    seriesColors={COLORS}
    granularity={Granularity.HOUR}
    timeZone="UTC"
    band={band}
    takesBand={takesBand}
  />
)

const settle = async (steps = 40) => {
  for (let i = 0; i < steps; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25))
    })
  }
}

const bandPaths = (container: HTMLElement) => [...container.querySelectorAll('g.chart-band path')]
const bandEdges = (container: HTMLElement) => bandPaths(container).filter(path => path.getAttribute('fill') === 'none')
// Where a path stops, from the plot's left.
const endOf = (path: Element) => Number(path.getAttribute('d')?.match(/([\d.]+),[\d.]+$/)?.[1])
const line = (container: HTMLElement) =>
  container.querySelector(`path[stroke="${COLORS[0].line}"][stroke-width="2"]`) as Element
const wash = (container: HTMLElement) =>
  [...container.querySelectorAll<SVGStopElement>('linearGradient[id^="area-gradient-series0"] stop')].map(
    stop => stop.style.stopOpacity,
  )
const yAxisMax = (container: HTMLElement) =>
  Math.max(
    ...Array.from(container.querySelectorAll('span'))
      .map(el => Number(el.textContent?.trim()))
      .filter(Number.isFinite),
  )

describe('a band of usual values', () => {
  it('is drawn behind the line, on an axis that reaches it', async () => {
    const { container } = render(chart(BAND))
    await settle()

    expect(bandPaths(container)).toHaveLength(1)
    expect(
      bandPaths(container)[0].compareDocumentPosition(line(container)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await waitFor(() => expect(yAxisMax(container)).toBeGreaterThanOrEqual(52))
  })

  // Two washes of one colour on top of each other would hide the band, most of all on dark.
  it('takes the place of the fill under the line', async () => {
    const { container, rerender } = render(chart(BAND))
    await settle()
    expect(wash(container).length).toBeGreaterThan(0)
    expect(wash(container).every(opacity => opacity === '0')).toBe(true)

    rerender(chart())
    await settle()
    expect(bandPaths(container)).toHaveLength(0)
    expect(wash(container).some(opacity => Number(opacity) > 0)).toBe(true)
  })

  it('leaves a gap where an hour has no range', async () => {
    const range = { low: 1, high: 9 }
    const { container } = render(
      chart({ label: 'Usual', ranges: [range, range, undefined, range, range] }, hourly(1, 2, 3, 4, 5)),
    )
    await settle()

    expect(bandPaths(container)[0].getAttribute('d')?.match(/M/g)).toHaveLength(2)
  })

  // A faint fill alone is under 3:1 against the page.
  it.each([
    ['high', 2],
    ['standard', 0],
  ] as const)('draws its edges for contrast %s: %i', async (contrast, edges) => {
    const store = createStore()
    store.set(themeContrastAtom, contrast)
    const { container } = render(<Provider store={store}>{chart(BAND)}</Provider>)
    await settle()

    expect(bandPaths(container)).toHaveLength(1 + edges)
    expect(bandEdges(container)).toHaveLength(edges)
  })

  // The fill has no height between a low and a high that are one number.
  it.each([
    ['a night with nobody', [0, 0, 2, 3], [0, 0, 9, 8], 1 / 3],
    ['the whole range', [5, 5, 5, 5], [5, 5, 5, 5], 1],
  ])('draws a line along %s where only one value is usual', async (_, lows, highs, share) => {
    const ranges = lows.map((low, i) => ({ low, high: highs[i] }))
    const { container } = render(chart({ label: 'Usual', ranges }, hourly(1, 2, 3, 4)))
    await settle()

    expect(bandEdges(container)).toHaveLength(1)
    expect(endOf(bandEdges(container)[0]) / endOf(line(container))).toBeCloseTo(share)
  })

  it('adds no line there in high contrast, whose edges already meet', async () => {
    const store = createStore()
    store.set(themeContrastAtom, 'high')
    const range = { low: 5, high: 5 }
    const { container } = render(
      <Provider store={store}>{chart({ label: 'Usual', ranges: [range, range, range] })}</Provider>,
    )
    await settle()
    expect(bandEdges(container)).toHaveLength(2)
  })

  it('adds the range as the last hover row, below the comparison', () => {
    const band = { label: 'Usual', ranges: [{ low: 28, high: 41 }, { low: 5, high: 5 }, undefined] }
    const { result } = renderHook(() =>
      useVendoredChartPrep(DATA, ['Visitors'], COLORS, Granularity.HOUR, 'UTC', undefined, COMPARISON, band),
    )
    const { chartData, tooltipRows } = result.current

    expect(tooltipRows(chartData[0]).at(-1)).toEqual({ color: '#4c8dff99', label: 'Usual', value: '28 to 41' })
    expect(tooltipRows(chartData[1]).at(-1)).toMatchObject({ label: 'Usual', value: '5' })
    expect(tooltipRows(chartData[2]).map(row => row.label)).toEqual(['Visitors', 'vs prior day'])
  })

  // Beside the pointer, a phone's chart has no room for two full numbers, and its tile cuts the box off.
  it('prints a long range as the axis does', () => {
    const band = {
      label: 'Usual',
      ranges: [
        { low: 828_951, high: 1_163_659 },
        { low: 940, high: 1_060 },
        { low: 1_204, high: 1_249 },
      ],
    }
    const { result } = renderHook(() =>
      useVendoredChartPrep(DATA, ['Visitors'], COLORS, Granularity.HOUR, 'UTC', undefined, undefined, band),
    )
    const { chartData, tooltipRows } = result.current

    expect(chartData.map(point => tooltipRows(point).at(-1)?.value)).toEqual(['829K to 1.2M', '940 to 1.1K', '1.2K'])
  })
})

// The vendored line waits out the axis's tween before it moves, and a band doesn't. Static skips the reveal, during
// which a new axis lands at once whatever the chart is told.
describe('a chart that takes a band', () => {
  // Two digits, as the band's top has, so the label column keeps its width.
  const FIRST = hourly(10, 20, 30)
  const moving = (band?: ChartBand, data = FIRST) => (
    <StaticChartPreviewProvider>{chart(band, data, true)}</StaticChartPreviewProvider>
  )
  const shapeOf = (path: Element) => path.getAttribute('d')

  it('has a new band land in its final place while the line glides to its own', async () => {
    const { container, rerender } = render(moving())
    rerender(moving(BAND, hourly(20, 10, 40)))
    const landed = shapeOf(bandPaths(container)[0])
    const from = shapeOf(line(container))
    await settle()

    expect(shapeOf(bandPaths(container)[0])).toBe(landed)
    expect(shapeOf(line(container))).not.toBe(from)
  })

  it('glides to the axis of a band that comes once the line is at rest', async () => {
    const { container, rerender } = render(moving())
    await settle()
    const before = shapeOf(line(container))

    rerender(moving(BAND))
    expect(shapeOf(line(container))).toBe(before)
    await settle()
    expect(shapeOf(line(container))).not.toBe(before)
  })
})
