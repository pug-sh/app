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
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const parent = vi.hoisted(() => ({ resize: (_: number) => {} }))

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { useState } = await import('react')
  return {
    ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) => {
      const [width, setWidth] = useState(800)
      parent.resize = setWidth
      return children({ width, height: 400 })
    },
  }
})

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

const PROPS = { seriesNames: ['Visitors'], seriesColors: COLORS, granularity: Granularity.HOUR, timeZone: 'UTC' }
const chart = (band?: ChartBand, data = DATA, takesBand = false) => (
  <AreaChart {...PROPS} data={data} band={band} takesBand={takesBand} />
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
// 2 px wide in an area, 2.5 as a line. The band's own edges are thinner.
const line = (container: HTMLElement) =>
  container.querySelector(
    ['2', '2.5'].map(width => `path[stroke="${COLORS[0].line}"][stroke-width="${width}"]`).join(),
  ) as Element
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

describe.each([
  ['an area', AreaChart],
  ['a line', LineChart],
])('a band of usual values behind %s', (_, Chart) => {
  const chart = (band?: ChartBand, data = DATA) => <Chart {...PROPS} data={data} band={band} />

  it('is drawn behind the line, on an axis that reaches it', async () => {
    const { container } = render(chart(BAND))
    await settle()

    expect(bandPaths(container)).toHaveLength(1)
    expect(
      bandPaths(container)[0].compareDocumentPosition(line(container)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await waitFor(() => expect(yAxisMax(container)).toBeGreaterThanOrEqual(52))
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
})

describe('a band of usual values', () => {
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

  it('adds the range as the last hover row, below the comparison', () => {
    const band = { label: 'Usual', ranges: [{ low: 28, high: 41 }, { low: 5, high: 5 }, undefined] }
    const { result } = renderHook(() =>
      useVendoredChartPrep(DATA, ['Visitors'], COLORS, Granularity.HOUR, 'UTC', { comparison: COMPARISON, band }),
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
      useVendoredChartPrep(DATA, ['Visitors'], COLORS, Granularity.HOUR, 'UTC', { band }),
    )
    const { chartData, tooltipRows } = result.current

    expect(chartData.map(point => tooltipRows(point).at(-1)?.value)).toEqual(['829K to 1.2M', '940 to 1.1K', '1.2K'])
  })
})

// Only the line moves. The vendored band would be wiped in, glide and morph with it.
describe('a chart that takes a band', () => {
  const FIRST = hourly(10, 20, 30)
  const NEXT = hourly(20, 10, 40)
  const LAST_BAND = { ...BAND, ranges: BAND.ranges.map(() => ({ low: 5, high: 50 })) }
  const shapeOf = (path: Element) => path.getAttribute('d')
  const still = (band: ChartBand | undefined, data: ChartPoint[]) => (
    <StaticChartPreviewProvider>{chart(band, data, true)}</StaticChartPreviewProvider>
  )

  it('draws the band whole while the line is wiped in', () => {
    const { container } = render(chart(BAND, FIRST, true))
    expect(line(container).closest('g[clip-path]')).not.toBeNull()
    expect(bandPaths(container)[0].closest('g[clip-path]')).toBeNull()
  })

  // Static skips the reveal, during which nothing glides.
  it.each<[string, ChartBand | undefined, ChartPoint[], ChartPoint[]]>([
    ['with the line', undefined, FIRST, NEXT],
    ['once the line is at rest', undefined, FIRST, FIRST],
    ['in place of the last one', LAST_BAND, FIRST, NEXT],
    ['as the y labels get narrower', undefined, hourly(10_000, 20_000, 30_000), NEXT],
  ])('keeps a band that comes %s where it lands, and glides the line', async (_, last, before, after) => {
    const { container, rerender } = render(still(last, before))
    await settle(24)
    rerender(still(BAND, after))
    const landed = shapeOf(bandPaths(container)[0])
    const from = shapeOf(line(container))
    await settle(24)

    expect(shapeOf(bandPaths(container)[0])).toBe(landed)
    expect(shapeOf(line(container))).not.toBe(from)
  })

  // As when the sidebar folds. The vendored line glides to a new width, and a band already there would part from it.
  it('keeps the band and the line together as the width changes', async () => {
    const { container } = render(still(BAND, FIRST))
    await settle(24)
    const right = (path: Element) =>
      Math.max(...Array.from(shapeOf(path)?.matchAll(/([\d.]+),/g) ?? [], ([, x]) => Number(x)))
    const before = right(line(container))

    act(() => parent.resize(1000))
    expect(right(line(container))).toBe(before)
    expect(right(bandPaths(container)[0])).toBe(before)
    await settle(24)
    expect(right(line(container))).toBe(before + 200)
    expect(right(bandPaths(container)[0])).toBe(before + 200)
  })
})
