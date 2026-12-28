import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  type TrendSeries,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { speak } from '@/test/speak'
import { wearTheme } from '@/test/wear-theme'
import type { StyleSpec } from '@/theme/style'
import { DeltaBadge, formatDelta, KpiTile, Sparkline } from './kpi-tile'

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 200, height: 40 }),
}))

// The badge encodes two separate things: the arrow is the direction the number moved, the color is
// whether that direction is good. Reading the color straight off the sign shipped a doubling bounce
// rate as a green win, so the two are asserted apart here.
describe('DeltaBadge', () => {
  it('colors a climbing lower-is-better metric as a regression', () => {
    render(<DeltaBadge pct={105.3} label="105.3%" lowerIsBetter />)
    expect(screen.getByText('105.3%').className).toContain('text-negative')
  })

  it('colors a falling lower-is-better metric as an improvement', () => {
    render(<DeltaBadge pct={-63.6} label="63.6%" lowerIsBetter />)
    expect(screen.getByText('63.6%').className).toContain('text-positive')
  })

  it('keeps the arrow on the direction the number moved, not on the color', () => {
    const { container } = render(<DeltaBadge pct={105.3} label="105.3%" lowerIsBetter />)
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('trending-up')
  })

  it('leaves higher-is-better metrics reading off the sign', () => {
    const { unmount } = render(<DeltaBadge pct={12} label="12.0%" />)
    expect(screen.getByText('12.0%').className).toContain('text-positive')
    unmount()

    render(<DeltaBadge pct={-12} label="12.0%" />)
    expect(screen.getByText('12.0%').className).toContain('text-negative')
  })

  // Two equal windows are not a regression, so flat stays green whichever way the metric runs.
  it('treats no change as unremarkable in both polarities', () => {
    const { unmount } = render(<DeltaBadge pct={0} label="0.0%" lowerIsBetter />)
    expect(screen.getByText('0.0%').className).toContain('text-positive')
    unmount()

    render(<DeltaBadge pct={0} label="0.0%" />)
    expect(screen.getByText('0.0%').className).toContain('text-positive')
  })
})

describe('Sparkline', () => {
  const linePath = (container: HTMLElement) => container.querySelector('path[fill="none"]')?.getAttribute('d')

  it('lays an all-zero window on the floor', () => {
    const { container } = render(<Sparkline points={Array.from({ length: 5 }, () => ({ value: 0 }))} />)
    expect(linePath(container)).toMatch(/^M0,40\D/)
  })

  it('floors baseline zero at 0', () => {
    const { container } = render(<Sparkline points={[{ value: 10 }, { value: 20 }]} baseline="zero" />)
    expect(linePath(container)).toMatch(/^M0,20\D/)
  })

  const strength = (style: StyleSpec, own: { strokeWidth?: number; fillOpacity?: number } = {}) => {
    const store = createStore()
    wearTheme(store, style)
    const { container } = render(
      <Provider store={store}>
        <Sparkline points={[{ value: 10 }, { value: 20 }]} {...own} />
      </Provider>,
    )
    return {
      line: container.querySelector('path[fill="none"]')?.getAttribute('stroke-width'),
      // The fill fades out downward, so its strength is its first stop.
      fill: container.querySelector('linearGradient stop')?.getAttribute('stop-opacity'),
    }
  }

  it('keeps its own strength in a theme that leaves charts alone', () => {
    expect(strength({ page: 'full' })).toEqual({ line: '1.75', fill: '0.22' })
    expect(strength({ page: 'full' }, { strokeWidth: 1.25, fillOpacity: 0.5 })).toEqual({ line: '1.25', fill: '0.5' })
  })

  it('is as light as the theme’s big charts, each at its own size', () => {
    expect(strength({ line: 1.5, area: 0.16 })).toEqual({ line: '1.3125', fill: '0.16' })
    expect(strength({ line: 1.5, area: 0.16 }, { strokeWidth: 1, fillOpacity: 0.5 })).toEqual({
      line: '0.75',
      fill: '0.16',
    })
  })

  it('is as heavy as them too', () => {
    expect(strength({ line: 4, area: 0.6 })).toEqual({ line: '3.5', fill: '0.6' })
  })
})

describe('KpiTile', () => {
  const series = (values: number[]) =>
    create(TrendSeriesSchema, {
      points: values.map((value, i) =>
        create(DataPointSchema, { time: timestampFromDate(new Date(Date.UTC(2026, 6, i + 1))), value }),
      ),
    })
  const kpi = (currentSeries: TrendSeries[], formatValue: (value: number) => string = String) => (
    <KpiTile
      tile={create(DashboardTileSchema)}
      currentSeries={currentSeries}
      aggregationFor={() => AggregationType.TOTAL}
      compare={{ series: [series([75])], label: 'vs previous', granularity: Granularity.DAY, fillRange: undefined }}
      formatValue={formatValue}
      formatDate={date => date.toISOString().slice(0, 10)}
    />
  )
  const sparklineIn = (container: HTMLElement) => container.querySelector('svg[role="img"]') as SVGSVGElement

  it('reads the hovered bucket into the headline and gives the window back on leave', () => {
    const { container } = render(kpi([series([10, 20, 0, 40, 50])]))
    expect(screen.queryByRole('img')).toBeNull()

    fireEvent.pointerMove(sparklineIn(container), { clientX: 100 })
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.getByText('2026-07-03')).toBeTruthy()
    expect(screen.getByText('vs previous').closest('.invisible')).toBeTruthy()

    fireEvent.pointerLeave(sparklineIn(container))
    expect(screen.getByText('120')).toBeTruthy()
    expect(screen.queryByText('2026-07-03')).toBeNull()
    expect(screen.getByText('vs previous').closest('.invisible')).toBeNull()
  })

  // The largest font size a figure may take, as a percentage of its tile's width.
  const fit = (text: string) => Number.parseFloat(screen.getByText(text).style.getPropertyValue('--fit'))

  // happy-dom lays nothing out, so each figure comes with the width Chrome gives it, in em.
  it.each([
    ['$1,234,567.89', 6.96],
    ['1,053,585', 4.85],
    ['1,111,111', 4.85],
    ['23h 59m', 4.15],
  ])('shrinks %s to one whole line in a narrow tile', (text, ems) => {
    render(kpi([series([10, 20])], () => text))
    expect(fit(text) * ems).toBeLessThanOrEqual(100)
    expect(fit(text) * ems).toBeGreaterThan(85)
    const figure = screen.getByText(text)
    expect(figure.className).toMatch(/\btext-\[clamp\([^)]*var\(--fit\)/)
    expect(figure.classList).toContain('truncate')
    // The unit measures the window when the tile is no container.
    expect(figure.closest('.\\@container')).toBeTruthy()
  })

  // It sizes itself, so the rule for display sizes never reaches it.
  it('draws the figure in the theme’s title font', () => {
    render(kpi([series([10, 20])]))
    expect(screen.getByText('30').classList).toContain('font-title')
  })

  it('keeps one size over a hovered bucket, unless the bucket needs more room', () => {
    const { container, rerender } = render(kpi([series([10, 20, 5, 40, 50])]))
    const size = fit('125')
    fireEvent.pointerMove(sparklineIn(container), { clientX: 100 })
    expect(fit('5')).toBe(size)

    rerender(kpi([series([0.5, 0.25, 1234.25, 0, 0])]))
    const longer = fit('1234.25')
    fireEvent.pointerLeave(sparklineIn(container))
    expect(longer).toBeLessThan(fit('1235'))
  })

  describe('for a measure whose buckets say nothing about the whole range', () => {
    const { AVG, PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
    const given = (total: number, values: number[]) => create(TrendSeriesSchema, { ...series(values), total })
    const headline = (aggregation: AggregationType, ...currentSeries: TrendSeries[]) => {
      const prior = { series: [given(8, [1, 100])], label: 'vs previous', granularity: Granularity.DAY }
      const { container } = render(
        <KpiTile
          tile={create(DashboardTileSchema)}
          currentSeries={currentSeries}
          aggregationFor={() => aggregation}
          compare={{ ...prior, fillRange: undefined }}
          formatValue={value => (Number.isNaN(value) ? 'none' : String(value))}
          formatDate={String}
        />,
      )
      return [...container.querySelectorAll('.tabular-nums')].map(({ textContent }) => textContent)
    }

    // An average of sessions has one as well.
    it.each([PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV, AVG])(
      "shows the server's total for %s, and compares it with the total before",
      aggregation => {
        expect(headline(aggregation, given(12, [5, 40, 9]))).toEqual(['12', '50.0%'])
      },
    )

    it('shows none for several series, which have no total together', () => {
      expect(headline(PERCENTILE, given(12, [5, 40]), given(3, [3, 3]))).toEqual(['none'])
    })
  })

  it('leaves a multi-series headline on the window', () => {
    const { container } = render(kpi([series([10, 20, 30, 40, 50]), series([1, 2, 3, 4, 5])]))
    fireEvent.pointerMove(sparklineIn(container), { clientX: 100 })
    expect(screen.getByText('165')).toBeTruthy()
    expect(screen.queryByText('2026-07-03')).toBeNull()
  })

  it('drops the readout when the sparkline unmounts under the pointer', () => {
    const { container, rerender } = render(kpi([series([10, 20, 30, 40, 50])]))
    fireEvent.pointerMove(sparklineIn(container), { clientX: 100 })
    expect(screen.getByText('30')).toBeTruthy()

    rerender(kpi([series([7])]))
    rerender(kpi([series([10, 20, 30, 40, 50])]))
    expect(screen.getByText('150')).toBeTruthy()
    expect(screen.queryByText('2026-07-03')).toBeNull()
  })
})

it('writes a change as the language writes a percentage', () => {
  expect(formatDelta(112.34, 100)?.label).toBe('12.3%')
  speak('ru')
  expect(formatDelta(112.34, 100)?.label).toBe('12,3\u00a0%')
})
