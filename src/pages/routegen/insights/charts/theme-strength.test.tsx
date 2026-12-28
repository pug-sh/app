import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  Granularity,
  TopKQuery_Dimension,
  TopKRowSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { wearTheme } from '@/test/wear-theme'
import { seriesColor } from '@/theme/data-palette'
import type { StyleSpec } from '@/theme/style'
import { TrafficRankedList } from '../../overview/traffic-ranked-list'
import { AreaChart } from './area-chart'
import { LineChart } from './line-chart'
import { TopKList } from './top-k-list'
import type { ChartPoint } from './types'

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0; without a real
// size they render nothing at all and every assertion below would vacuously pass.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

const COLORS = [seriesColor('#ff7a1f'), seriesColor('#2b7dff')]
const points = (series: number): ChartPoint[] =>
  [1, 5, 3].map((value, hour) => ({
    date: new Date(Date.UTC(2026, 6, 19, hour)),
    values: Array.from({ length: series }, (_, i) => value + i),
  }))
const COMPARISON = { label: 'vs prior day', values: [4, 5, 6], color: seriesColor('#ff7a1f99') }
const BAND = { label: 'Usually', ranges: [1, 1, 1].map(low => ({ low, high: 6 })) }

// Undefined is Pug, as the app starts.
const wearing = (style: StyleSpec | undefined) => {
  const store = createStore()
  if (style) wearTheme(store, style)
  return ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
}

const chart = (Chart: typeof AreaChart | typeof LineChart, series: number, extra: object = {}) => (
  <Chart
    data={points(series)}
    seriesNames={['Orange', 'Blue'].slice(0, series)}
    seriesColors={COLORS.slice(0, series)}
    granularity={Granularity.HOUR}
    timeZone="UTC"
    {...extra}
  />
)
const lineWidths = (color: string) =>
  new Set([...document.querySelectorAll(`path[stroke="${color}"]`)].map(path => path.getAttribute('stroke-width')))
// A fill fades out downward, so its strength is its gradient's first stop.
const fills = () =>
  [...document.querySelectorAll('linearGradient[id^="area-gradient-series"]')].map(
    gradient =>
      gradient.querySelector('stop')?.style.stopOpacity || gradient.querySelector('stop')?.getAttribute('stop-opacity'),
  )

describe('a chart’s strength', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is what it was in a theme that leaves it alone', () => {
    const { unmount } = render(chart(AreaChart, 1), { wrapper: wearing({ page: 'full' }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['2']))
    expect(fills()).toEqual(['0.1'])
    unmount()
    render(chart(LineChart, 1), { wrapper: wearing({ page: 'full' }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['2.5']))
  })

  it('is the theme’s own for a line and the fill under it', () => {
    const { unmount } = render(chart(AreaChart, 1), { wrapper: wearing({ line: 3, area: 0.42 }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['3']))
    expect(fills()).toEqual(['0.42'])
    unmount()
    render(chart(LineChart, 1, { comparison: COMPARISON }), { wrapper: wearing({ line: 3 }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['3']))
    // The dashed line it is compared with stays the quieter of the two.
    expect(lineWidths('#ff7a1f99')).toEqual(new Set(['1.5']))
  })

  // At its own 1.5 it would be as heavy as the line it is compared with.
  it.each([
    ['an area chart', AreaChart],
    ['a line chart', LineChart],
  ])('keeps the dashed line of %s thinner than a thin one', (_, Chart) => {
    render(chart(Chart, 1, { comparison: COMPARISON }), { wrapper: wearing({ line: 1.5 }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['1.5']))
    expect(lineWidths('#ff7a1f99')).toEqual(new Set(['1.125']))
  })

  // A coarser screen can't draw a line thinner than one of its own pixels, only fainter. happy-dom's screen has a ratio
  // of 1.
  it.each([
    ['an area chart', AreaChart],
    ['a line chart', LineChart],
  ])('draws a line under 1px of %s one of the screen’s pixels wide', (_, Chart) => {
    render(chart(Chart, 1, { comparison: COMPARISON }), { wrapper: wearing({ line: 0.6 }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['1']))
    expect(lineWidths('#ff7a1f99')).toEqual(new Set(['0.75']))
  })

  it('draws it as thin as the theme says where the screen’s pixels are fine enough', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    render(chart(AreaChart, 1, { comparison: COMPARISON }), { wrapper: wearing({ line: 0.6 }) })
    expect(lineWidths('#ff7a1f')).toEqual(new Set(['0.6']))
    expect([...lineWidths('#ff7a1f99')].map(Number)).toEqual([expect.closeTo(0.45, 10)])
  })

  // Strong fills over each other mix into grey.
  it('goes back to the faint fill the moment there is a second series, and keeps the line', () => {
    const { rerender } = render(chart(AreaChart, 1), { wrapper: wearing({ line: 3, area: 0.42 }) })
    rerender(chart(AreaChart, 2))
    expect(fills()).toEqual(['0.1', '0.1'])
    expect(lineWidths('#2b7dff')).toEqual(new Set(['3']))
  })

  it('has no fill at all over the usual band', () => {
    render(chart(AreaChart, 1, { band: BAND, takesBand: true }), { wrapper: wearing({ area: 0.42 }) })
    expect(fills()).toEqual(['0'])
  })
})

const ROWS = [
  create(TopKRowSchema, { dimensionValue: 'chrome', value: 10 }),
  create(TopKRowSchema, { dimensionValue: 'safari', value: 5 }),
  create(TopKRowSchema, { value: 2, isOthers: true }),
]
const topK = (
  <TopKList rows={ROWS} dimension={TopKQuery_Dimension.PROPERTY} property="$browser" metric={AggregationType.TOTAL} />
)
const traffic = (onRowClick?: () => void) => (
  <TrafficRankedList
    showShare
    onRowClick={onRowClick}
    rows={[
      { key: 'a', label: 'chrome', value: 10, muted: false },
      { key: 'b', label: 'safari', value: 5, muted: false },
      { key: 'c', label: '(others)', value: 2, muted: true },
    ]}
  />
)

describe.each([
  ['a top list', topK],
  ['a traffic list', traffic()],
  ['a traffic list to filter by', traffic(() => {})],
])('%s', (_, list) => {
  const rowOf = (label: string) => screen.getByText(label).closest<HTMLElement>('.relative.mb-0\\.5') as HTMLElement
  const barOf = (label: string) =>
    [...rowOf(label).querySelectorAll('span')].find(span => span.style.width.endsWith('%')) as HTMLElement
  const inks = (label: string) =>
    ['--muted-foreground', '--faint', '--link', '--negative'].map(name => rowOf(label).style.getPropertyValue(name))
  const BODY = 'var(--foreground)'

  it('is as faint as it was in a theme that leaves it alone, in its own inks', () => {
    render(list, { wrapper: wearing({ page: 'full' }) })
    expect(['chrome', 'safari', '(others)'].map(label => barOf(label).style.opacity)).toEqual(['0.2', '0.2', '0.12'])
    expect(inks('chrome')).toEqual(['', '', '', ''])
  })

  it('takes the theme’s strength, and writes everything on it in body ink', () => {
    render(list, { wrapper: wearing({ bars: 0.45 }) })
    expect(['chrome', 'safari'].map(label => barOf(label).style.opacity)).toEqual(['0.45', '0.45'])
    expect(inks('chrome')).toEqual([BODY, BODY, BODY, BODY])
    expect(inks('safari')).toEqual([BODY, BODY, BODY, BODY])
  })

  it('leaves the catch-all faint and grey', () => {
    render(list, { wrapper: wearing({ bars: 0.45 }) })
    expect(barOf('(others)').style.opacity).toBe('0.12')
    expect(inks('(others)')).toEqual(['', '', '', ''])
  })

  it('keeps its own inks on a bar that is no stronger than today’s', () => {
    render(list, { wrapper: wearing({ bars: 0.15 }) })
    expect(barOf('chrome').style.opacity).toBe('0.15')
    expect(inks('chrome')).toEqual(['', '', '', ''])
  })
})

describe('pointing at a row of a top list', () => {
  const bar = () =>
    [...(screen.getByText('chrome').closest('.relative.mb-0\\.5') as HTMLElement).querySelectorAll('span')].find(span =>
      span.style.width.endsWith('%'),
    ) as HTMLElement
  const point = () =>
    act(() => fireEvent.mouseEnter(screen.getByText('chrome').closest('.relative.mb-0\\.5') as Element))

  it('strengthens a faint bar', () => {
    render(topK, { wrapper: wearing(undefined) })
    point()
    expect(bar().style.opacity).toBe('0.32')
  })

  // It would take the text on it under the contrast the theme was checked at. The other rows fade either way.
  it('leaves a strong one as it is', () => {
    render(topK, { wrapper: wearing({ bars: 0.45 }) })
    point()
    expect(bar().style.opacity).toBe('0.45')
    expect(screen.getByText('safari').closest('.relative.mb-0\\.5')?.className).toContain('opacity-45')
  })
})
