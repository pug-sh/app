import { create } from '@bufbuild/protobuf'
import { render, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightQuerySpecSchema, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ChartContextValue, ChartProvider } from '@/components/charts/chart-context'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import type { SeriesColor } from '@/lib/event-colors'
import { speak } from '@/test/speak'
import { VIVID, wearTheme } from '@/test/wear-theme'
import { sessionFormat } from '../sessions'
import type { ValueFormat } from '../value-format'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { CandlestickChart } from './candlestick-chart'
import { CHART_MARGIN, Y_LABEL_GAP } from './common'
import { ChartTooltip } from './date-labels'
import { axisLabelWidth, yAxisLabelWidth } from './helpers'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const WIDTH = 800
const size = vi.hoisted(() => ({ height: 400 }))
afterEach(() => {
  size.height = 400
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing to measure.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: WIDTH, height: size.height }),
}))

// Stands in for upstream's tooltip, drawing its date pill only when asked to, so a second pill shows up here.
vi.mock('@/components/charts/tooltip', () => ({
  ChartTooltip: ({ showDatePill = true }: { showDatePill?: boolean }) =>
    showDatePill ? <div data-upstream-pill /> : null,
}))

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

// Spans two days, so every hour label carries the day and is the widest the axis draws. Five buckets all
// get a label, so the end ones sit on the plot edges.
const HOURLY: ChartPoint[] = Array.from({ length: 5 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 6, 19, 22 + i)),
  values: [i],
}))
const THOUSANDS = HOURLY.map(p => ({ ...p, values: p.values.map(v => v * 25_000) }))

const CHARTS = [
  ['line', LineChart],
  ['area', AreaChart],
  ['bar', BarChart],
] as const

const renderChart = (Chart: (typeof CHARTS)[number][1], data = HOURLY, valueFormat?: ValueFormat) =>
  render(
    <Chart
      data={data}
      seriesNames={['page_view']}
      seriesColors={COLORS}
      granularity={Granularity.HOUR}
      timeZone="UTC"
      valueFormat={valueFormat}
    />,
  )

const xAxisLabels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('div[style*="bottom: 12px"]'))
    .map(el => ({ x: Number.parseFloat(el.style.left), text: el.textContent ?? '' }))
    .filter(label => label.text !== '')

const yLabelColumn = (container: HTMLElement) => {
  const column = container.querySelector<HTMLElement>('div.absolute.overflow-hidden')
  return {
    width: Number.parseFloat(column?.style.width ?? ''),
    pad: Number.parseFloat(column?.querySelector<HTMLElement>('div')?.style.paddingRight ?? ''),
    labels: Array.from(column?.querySelectorAll('span') ?? [], span => span.textContent ?? ''),
  }
}

const fitsYLabels = (container: HTMLElement, scale = 1) => {
  const { width, pad, labels } = yLabelColumn(container)
  expect(labels.length).toBeGreaterThan(1)
  expect(width - pad).toBe(Math.ceil(Math.max(...labels.map(label => yAxisLabelWidth(label))) * scale))
  return width
}

const plotLeft = (container: HTMLElement) =>
  Number(
    container
      .querySelector('svg > g[transform^="translate("]')
      ?.getAttribute('transform')
      ?.match(/translate\(([\d.]+)/)?.[1],
  )

// The right margin used to be 40px only so the last label, centred on the last bucket, had room to hang
// past the plot. It only clears the hover halo now, so the labels have to be kept inside the chart instead.
describe('chart edges', () => {
  it('counts a Chinese letter in a suffix as a full em', () => {
    expect(yAxisLabelWidth('5 用户')).toBe(8 + 3.5 + 12 + 12)
  })

  it('counts an emoji in a suffix as wider still', () => {
    expect(yAxisLabelWidth(`5 ${String.fromCodePoint(0x1f525)}`)).toBe(8 + 3.5 + 16)
  })

  // Not bars: upstream insets their ends by half a bucket.
  for (const [name, Chart] of CHARTS.slice(0, 2)) {
    it.each(['en', 'zh'] as const)(`${name}: keeps the end date labels inside the chart in %s`, language => {
      speak(language)
      const labels = xAxisLabels(renderChart(Chart).container)
      expect(labels.length).toBeGreaterThan(1)

      for (const { x, text } of labels.filter((_, i) => i === 0 || i === labels.length - 1)) {
        const half = axisLabelWidth(text) / 2
        expect(x - half).toBeGreaterThanOrEqual(0)
        expect(x + half).toBeLessThanOrEqual(WIDTH)
      }
    })
  }

  for (const [name, Chart] of CHARTS) {
    // Another font's 1 can be wider than Inter's, and a column counted for Inter's cuts off the start of a label.
    it(`${name}: counts the y labels in the theme's font`, () => {
      const store = createStore()
      wearTheme(store, {}, VIVID, { text: 'source-serif-4' })
      const data = HOURLY.map(p => ({ ...p, values: p.values.map(v => v * 25) }))
      const { container } = render(
        <Provider store={store}>
          <Chart
            data={data}
            seriesNames={['purchase']}
            seriesColors={COLORS}
            granularity={Granularity.HOUR}
            timeZone="UTC"
            valueFormat={{ kind: VisualizationOptions_YAxisFormat.CURRENCY_USD }}
          />
        </Provider>,
      )
      const { width, pad, labels } = yLabelColumn(container)
      expect(labels).toContain('$100')
      expect(width - pad).toBe(Math.ceil(yAxisLabelWidth('$100', 'source-serif-4')))
      expect(width - pad).toBeGreaterThan(yAxisLabelWidth('$100'))
    })

    it(`${name}: leaves a gap between the y labels and the plot`, () => {
      const { container } = renderChart(Chart)
      const { width, pad, labels } = yLabelColumn(container)
      expect(labels.length).toBeGreaterThan(1)
      expect(plotLeft(container) - (width - pad)).toBe(Y_LABEL_GAP)
    })

    // The column was a fixed 40px, so a lone digit sat indented in room kept for a longer label and
    // "100,000" overflowed it. Read off the labels the axis drew, so a change to upstream's domain shows here.
    it(`${name}: sizes the y label column to the widest label it draws`, () => {
      const short = fitsYLabels(renderChart(Chart).container)
      const long = fitsYLabels(
        renderChart(Chart, THOUSANDS, { kind: VisualizationOptions_YAxisFormat.NUMBER }).container,
      )
      expect(short).toBeLessThan(long)
    })

    // Y_TICK_COUNT drives the labels and the grid rows alike, so every label sits on a line.
    it(`${name}: draws a grid row for every y label`, () => {
      const { container } = renderChart(
        Chart,
        HOURLY.map((p, i) => ({ ...p, values: [i === 2 ? 146 : 0] })),
      )
      const { labels } = yLabelColumn(container)
      expect(labels.length).toBeGreaterThan(1)
      expect(container.querySelectorAll('g.chart-grid line')).toHaveLength(labels.length)
    })

    // Eight labels of 12 px ran together on a plot this short, where six still read.
    it(`${name}: draws fewer y labels where they would crowd, each with its row`, () => {
      size.height = 140
      const drawn = (peak: number) => {
        const data = HOURLY.map((p, i) => ({ ...p, values: [i === 2 ? peak : 0] }))
        const { container, unmount } = renderChart(Chart, data)
        const { labels } = yLabelColumn(container)
        expect(container.querySelectorAll('g.chart-grid line')).toHaveLength(labels.length)
        unmount()
        return labels
      }

      expect(drawn(490)).toEqual(['0', '100', '200', '300', '400', '500'])
      expect(drawn(690)).toEqual(['0', '200', '400', '600'])
    })

    // Peaks where dropping the nice step, or asking for four or six ticks, changes the labels drawn. The "." makes
    // the width fractional, so it has to round up.
    it(`${name}: fits the labels upstream's domain and tick count decide`, () => {
      for (const peak of [8.5, 0.27, 0.35]) {
        const data = HOURLY.map((p, i) => ({ ...p, values: [i === 2 ? peak : 0] }))
        fitsYLabels(renderChart(Chart, data, { kind: VisualizationOptions_YAxisFormat.PERCENT }).container)
      }
    })

    it(`${name}: fits duration labels`, () => {
      const data = HOURLY.map((p, i) => ({ ...p, values: [i * 1_234_567] }))
      const { container } = renderChart(Chart, data, { kind: VisualizationOptions_YAxisFormat.DURATION_MS })
      fitsYLabels(container)
      expect(yLabelColumn(container).labels).toContain('1h 23m')
    })

    it(`${name}: leaves the decimals of a bounce rate off, but not those that a tile asks for`, () => {
      const data = HOURLY.map((p, i) => ({ ...p, values: [i * 5.4] }))
      const drawn = (format: ValueFormat | undefined) => {
        const { container, unmount } = renderChart(Chart, data, format)
        fitsYLabels(container)
        const { labels } = yLabelColumn(container)
        unmount()
        return labels
      }
      const bounced = create(InsightQuerySpecSchema, { session: { metric: SessionMetric.BOUNCE_RATE } })
      const own = { kind: VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED, decimals: 1 }
      expect(drawn(sessionFormat(bounced))).toEqual(['0%', '5%', '10%', '15%', '20%', '25%'])
      expect(drawn(own)).toEqual(['0.0%', '5.0%', '10.0%', '15.0%', '20.0%', '25.0%'])
    })
  }

  // text-xs is rem, so the browser's font size setting scales every label past a column sized for 12px.
  it('scales the y label column with the root font size', () => {
    document.documentElement.style.fontSize = '20px'
    try {
      fitsYLabels(renderChart(LineChart).container, 1.25)
    } finally {
      document.documentElement.style.removeProperty('font-size')
    }
  })

  // The axis fades its old labels out as a new domain lands, so a column that narrowed with the data would clip the
  // old, wider ones. Static skips the reveal, during which a new domain snaps instead of tweening.
  it('keeps the y label column until the labels narrow', async () => {
    const chart = (data: ChartPoint[]) => (
      <StaticChartPreviewProvider>
        <LineChart
          data={data}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="UTC"
          valueFormat={{ kind: VisualizationOptions_YAxisFormat.NUMBER }}
        />
      </StaticChartPreviewProvider>
    )
    const { container, rerender } = render(chart(THOUSANDS))
    const wide = fitsYLabels(container)

    rerender(chart(HOURLY))
    fitsYLabels(container)
    await waitFor(() => expect(fitsYLabels(container)).toBeLessThan(wide), { timeout: 2000 })
  })

  // The plot moves with its column, and a band is to stay where it lands.
  it('area: narrows the y label column at once on a chart that takes a band, and cuts no label', () => {
    const chart = (data: ChartPoint[]) => (
      <StaticChartPreviewProvider>
        <AreaChart
          data={data}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="UTC"
          takesBand
        />
      </StaticChartPreviewProvider>
    )
    const { container, rerender } = render(chart(THOUSANDS))
    const wide = fitsYLabels(container)

    rerender(chart(HOURLY))
    expect(fitsYLabels(container)).toBeLessThan(wide)
  })

  // The overview's traffic chart takes its axis from whichever period peaks higher.
  for (const [name, Chart] of CHARTS.slice(0, 2)) {
    it(`${name}: fits the y labels to a prior period that out-peaks this one`, () => {
      const comparison = { label: 'Previous period', values: HOURLY.map((_, i) => i * 100), color: COLORS[0] }
      const { container } = render(
        <Chart
          data={HOURLY}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="UTC"
          comparison={comparison}
        />,
      )
      fitsYLabels(container)
    })
  }

  it('area: fits the y labels to a band that is taller than the line', () => {
    const ranges = HOURLY.map((_, i) => ({ low: 0, high: (i + 1) * 24_000 }))
    const { container } = render(
      <AreaChart
        data={HOURLY}
        seriesNames={['page_view']}
        seriesColors={COLORS}
        granularity={Granularity.HOUR}
        timeZone="UTC"
        valueFormat={{ kind: VisualizationOptions_YAxisFormat.NUMBER }}
        band={{ label: 'Usual', ranges }}
      />,
    )
    fitsYLabels(container)
    expect(yLabelColumn(container).labels).toContain('120,000')
  })

  for (const [name, Chart] of CHARTS) {
    it(`${name}: fits the y labels to a goal above the peak`, () => {
      const { container } = render(
        <Chart
          data={HOURLY}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="UTC"
          valueFormat={{ kind: VisualizationOptions_YAxisFormat.NUMBER }}
          goals={[{ value: 120_000, label: 'Plan' }]}
        />,
      )
      fitsYLabels(container)
      expect(yLabelColumn(container).labels).toContain('120,000')
    })
  }

  it('bar: ends a percent stack at 100%, though its shares can add up to a hair more', () => {
    const { container } = render(
      <BarChart
        data={HOURLY.map(p => ({ ...p, values: [27, 20, 5] }))}
        seriesNames={['a', 'b', 'c']}
        seriesColors={[...COLORS, ...COLORS, ...COLORS]}
        granularity={Granularity.HOUR}
        timeZone="UTC"
        stacked
        percentStack
      />,
    )
    fitsYLabels(container)
    expect(yLabelColumn(container).labels.at(-1)).toBe('100%')
  })

  it('bar: fits the y labels to the stacks, not the tallest bar', () => {
    const { container } = render(
      <BarChart
        data={HOURLY.map(p => ({ ...p, values: [6, 6] }))}
        seriesNames={['a', 'b']}
        seriesColors={[...COLORS, ...COLORS]}
        granularity={Granularity.HOUR}
        timeZone="UTC"
        stacked
      />,
    )
    fitsYLabels(container)
  })

  it('draws one date pill, stopped at the right edge of the chart', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const data = HOURLY.map(p => ({ date: p.date }))
    const last = data.length - 1
    const margin = { ...CHART_MARGIN, left: 40, bottom: 40 }
    const innerWidth = WIDTH - margin.left - margin.right
    const value = {
      data,
      xAccessor: (d: Record<string, unknown>) => d.date as Date,
      dateLabels: data.map(() => ''),
      width: WIDTH,
      height: size.height,
      innerWidth,
      margin,
      containerRef: { current: host },
      tooltipData: { point: data[last], index: last, x: innerWidth, yPositions: {} },
    } as unknown as ChartContextValue

    render(
      <ChartProvider value={value}>
        <ChartTooltip />
      </ChartProvider>,
    )

    expect(document.querySelector('[data-upstream-pill]')).toBeNull()
    const pill = host.querySelector<HTMLElement>('.z-50')
    expect(pill?.style.getPropertyValue('--pill-x')).toBe(`${margin.left + innerWidth}`)
    expect(pill?.style.translate).toContain(`clamp(calc(var(--pill-x) * -1px), -50%, calc(${WIDTH}px`)
  })
})

// Its axis starts near the lowest value, so its labels are none of those that an axis from 0 would have.
it.each([
  ['a half between two counts', 369, 369],
  ['counts that shorten alike', 34_215, 34_216],
  ['a drop below zero', -1234, 5],
])('candles: fits the y labels to %s, and has no two alike', (_name, low, high) => {
  const date = HOURLY[0].date
  const { container } = render(
    <CandlestickChart
      data={[{ date, firstAt: date, lastAt: date, open: low, high, low, close: high }]}
      seriesNames={['page_view']}
      seriesColors={COLORS}
      granularity={Granularity.HOUR}
      timeZone="UTC"
    />,
  )
  fitsYLabels(container)
  const { labels } = yLabelColumn(container)
  expect(new Set(labels).size).toBe(labels.length)
})

it('a percent stack with a loss runs from -100% to 100%', () => {
  const { container } = render(
    <BarChart
      data={HOURLY.map(p => ({ ...p, values: [3, -1] }))}
      seriesNames={['a', 'b']}
      seriesColors={[...COLORS, ...COLORS]}
      granularity={Granularity.HOUR}
      timeZone="UTC"
      stacked
      percentStack
    />,
  )
  fitsYLabels(container)
  const { labels } = yLabelColumn(container)
  expect([labels[0], labels.at(-1)]).toEqual(['-100%', '100%'])
})

it('a percent stack runs from 0 to 100%', () => {
  const { container } = render(
    <BarChart
      data={HOURLY.map(p => ({ ...p, values: [27, 20, 5] }))}
      seriesNames={['a', 'b', 'c']}
      seriesColors={[...COLORS, ...COLORS, ...COLORS]}
      granularity={Granularity.HOUR}
      timeZone="UTC"
      stacked
      percentStack
    />,
  )
  const { labels } = yLabelColumn(container)
  expect([labels[0], labels.at(-1)]).toEqual(['0%', '100%'])
})

it('fits the y labels to the lowest of two goals', () => {
  for (const [, Chart] of CHARTS) {
    const { container } = render(
      <Chart
        data={HOURLY}
        seriesNames={['page_view']}
        seriesColors={COLORS}
        granularity={Granularity.HOUR}
        timeZone="UTC"
        valueFormat={{ kind: VisualizationOptions_YAxisFormat.NUMBER }}
        goals={[
          { value: 4, label: '' },
          { value: -120_000, label: 'Floor' },
        ]}
      />,
    )
    fitsYLabels(container)
    expect(yLabelColumn(container).labels).toContain('-120,000')
  }
})
