import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { OTHERS_SERIES_COLOR, type SeriesColor } from '@/lib/event-colors'
import { PieChart } from './pie-chart'
import { buildRangeSeriesValues } from './range-series-values'
import type { ChartPoint } from './types'

const COLORS: SeriesColor[] = [
  { line: '#2563eb', fill: '#2563eb1a', dot: '#2563eb' },
  { line: '#16a34a', fill: '#16a34a1a', dot: '#16a34a' },
  { line: '#dc2626', fill: '#dc26261a', dot: '#dc2626' },
]

const data: ChartPoint[] = [
  { date: new Date('2026-07-29T00:00:00Z'), values: [10, 4, 0] },
  { date: new Date('2026-07-30T00:00:00Z'), values: [20, 8, 0] },
]

describe('PieChart', () => {
  it('collapses each series with its aggregation rule', () => {
    expect(
      buildRangeSeriesValues(data, ['loaded', 'answered', 'unused'], COLORS, [
        AggregationType.TOTAL,
        AggregationType.AVG,
        AggregationType.TOTAL,
      ]).map(slice => slice.value),
    ).toEqual([30, 6, 0])
  })

  it("takes a formula's slice from its total, not its buckets", () => {
    const slices = buildRangeSeriesValues(
      data,
      ['loaded', 'rate'],
      COLORS,
      [AggregationType.TOTAL, AggregationType.TOTAL],
      [undefined, 0.25],
    )
    expect(slices.map(slice => slice.value)).toEqual([30, 0.25])
  })

  describe('of a measure that only the server can total', () => {
    const { PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
    const drawn = (aggregation: AggregationType, totals: number[]) => {
      const names = totals.map((_, index) => `split ${index}`)
      const aggregations = names.map(() => aggregation)
      return render(
        <PieChart data={data} seriesNames={names} seriesColors={COLORS} aggregations={aggregations} totals={totals} />,
      )
    }

    it.each([PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV])('has no total or shares of one for %s', aggregation => {
      drawn(aggregation, [30, 12])
      expect(screen.queryByText('total')).toBeNull()
      expect(screen.queryByText('42')).toBeNull()
      expect(screen.queryByText(/%/)).toBeNull()
      expect(screen.getByText('30')).toBeTruthy()
      expect(screen.getByRole('img', { name: 'split 0: 30' })).toBeTruthy()

      fireEvent.mouseEnter(screen.getByRole('img', { name: 'split 1: 12' }))
      expect(screen.getAllByText('split 1')).toHaveLength(2)
      expect(screen.getAllByText('12')).toHaveLength(2)
    })

    it('has none where a split of 0 leaves only one slice', () => {
      drawn(STDDEV, [30, 0])
      expect(screen.queryByText('total')).toBeNull()
      expect(screen.queryByText(/%/)).toBeNull()
      expect(screen.getAllByRole('img').map(slice => slice.getAttribute('aria-label'))).toEqual(['split 0: 30'])
    })

    it('has a total where it is of one series', () => {
      drawn(PERCENTILE, [30])
      expect(screen.getByText('total')).toBeTruthy()
      expect(screen.getByRole('img', { name: 'split 0: 30 (100.0%)' })).toBeTruthy()
    })
  })

  it('leaves a day without a value out of an average', () => {
    const days = [40, Number.NaN, 10].map((value, day) => ({
      date: new Date(Date.UTC(2026, 6, day + 1)),
      values: [value],
    }))
    expect(buildRangeSeriesValues(days, ['iOS'], COLORS, [AggregationType.AVG]).map(slice => slice.value)).toEqual([25])
  })

  it('renders positive series as accessible slices and omits empty ones', () => {
    render(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    expect(screen.getByRole('group', { name: 'Pie chart' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'loaded: 30 (71.4%)' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'answered: 12 (28.6%)' })).toBeTruthy()
    expect(screen.queryByRole('img', { name: /unused/ })).toBeNull()
    expect(document.querySelector('[data-pie-label="loaded"]')).toBeTruthy()
    expect(document.querySelector('[data-pie-label="answered"]')).toBeTruthy()
  })

  // A dark outline smudges on pale slices, so the ink follows the fill.
  it('sets a label in white on a deep slice and near-black on a pale one', () => {
    render(
      <PieChart
        data={[{ date: new Date('2026-07-29T00:00:00Z'), values: [10, 10] }]}
        seriesNames={['deep', 'pale']}
        seriesColors={[
          { line: '#1e3a8a', fill: '#1e3a8a1a', dot: '#1e3a8a' },
          { line: '#e0b860', fill: '#e0b8601a', dot: '#e0b860' },
        ]}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )
    const deep = document.querySelector('[data-pie-label="deep"]')
    const pale = document.querySelector('[data-pie-label="pale"]')
    expect(deep?.getAttribute('class')).toContain('fill-white')
    expect(pale?.getAttribute('class')).toContain('fill-[#171717]')
    expect(pale?.getAttribute('stroke')).toBeNull()
  })

  it('sets the remainder slice, drawn in an ink token, in the ink that reads on it in each mode', () => {
    render(
      <PieChart
        data={[{ date: new Date('2026-07-29T00:00:00Z'), values: [10, 10] }]}
        seriesNames={['deep', '$others']}
        seriesColors={[{ line: '#1e3a8a', fill: '#1e3a8a1a', dot: '#1e3a8a' }, OTHERS_SERIES_COLOR]}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )
    const others = document.querySelector('[data-pie-label="$others"]')?.getAttribute('class')
    expect(others).toContain('fill-[#171717]')
    expect(others).toContain('dark:fill-white')
  })

  it('omits collision-prone labels for small slices without hiding their accessible name', () => {
    render(
      <PieChart
        data={[{ date: new Date('2026-07-30T00:00:00Z'), values: [99, 1] }]}
        seriesNames={['large', 'small']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    expect(document.querySelector('[data-pie-label="large"]')).toBeTruthy()
    expect(document.querySelector('[data-pie-label="small"]')).toBeNull()
    expect(screen.getByRole('img', { name: 'small: 1 (1.0%)' })).toBeTruthy()
  })

  it('can hide visual slice labels without hiding accessible slice names', () => {
    render(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
        showLabels={false}
      />,
    )

    expect(document.querySelector('[data-pie-label="loaded"]')).toBeNull()
    expect(screen.getByRole('img', { name: 'loaded: 30 (71.4%)' })).toBeTruthy()
  })

  it('shows the focused slice name and value in the donut centre', () => {
    render(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    fireEvent.focus(screen.getByRole('img', { name: 'answered: 12 (28.6%)' }))

    expect(document.querySelector('[data-pie-active-label]')?.textContent).toBe('answered')
    expect(screen.getByText('12 · 28.6%')).toBeTruthy()
  })

  it('cuts a name by the room it takes, which is twice as much for a Chinese letter', () => {
    const names = ['波斯尼亚和黑塞哥维那', 'checkout_completed']
    const both = [AggregationType.TOTAL, AggregationType.TOTAL]
    render(<PieChart data={data} seriesNames={names} seriesColors={COLORS} aggregations={both} />)
    const drawn = [...document.querySelectorAll('[data-pie-label] > tspan:first-child')].map(name => name.textContent)
    expect(drawn).toEqual(['波斯尼亚和黑塞…', 'checkout_comple…'])

    fireEvent.focus(screen.getByRole('img', { name: /^波斯尼亚/ }))
    expect(document.querySelector('[data-pie-active-label]')?.textContent).toBe('波斯尼亚和黑塞哥…')
  })

  // Medium in Pug, whose titles are lighter than that, so a theme's weight counts only once it's heavier.
  it('draws the centre in the theme’s title font, never lighter than a label', () => {
    render(
      <PieChart data={data} seriesNames={['loaded']} seriesColors={COLORS} aggregations={[AggregationType.TOTAL]} />,
    )
    const centre = document.querySelector('[data-pie-active-label]')
    expect(centre?.classList).toContain('font-(family-name:--title-font)')
    expect(centre?.classList).toContain('font-[max(500,var(--title-weight))]')
  })

  it('highlights a keyboard-focused slice', () => {
    render(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    const answered = screen.getByRole('img', { name: 'answered: 12 (28.6%)' })
    fireEvent.focus(answered)

    expect(screen.getByRole('img', { name: 'loaded: 30 (71.4%)' }).getAttribute('opacity')).toBe('0.3')
    expect(answered.getAttribute('opacity')).toBe('0.9')
  })

  it('clears the active selection when refreshed data removes its slice', () => {
    const { rerender } = render(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    fireEvent.focus(screen.getByRole('img', { name: 'answered: 12 (28.6%)' }))
    rerender(
      <PieChart data={data} seriesNames={['loaded']} seriesColors={COLORS} aggregations={[AggregationType.TOTAL]} />,
    )

    expect(screen.getByRole('img', { name: 'loaded: 30 (100.0%)' }).getAttribute('opacity')).toBe('0.9')

    rerender(
      <PieChart
        data={data}
        seriesNames={['loaded', 'answered', 'unused']}
        seriesColors={COLORS}
        aggregations={[AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    expect(screen.getByRole('img', { name: 'loaded: 30 (71.4%)' }).getAttribute('opacity')).toBe('0.9')
    expect(screen.getByRole('img', { name: 'answered: 12 (28.6%)' }).getAttribute('opacity')).toBe('0.9')
  })

  it('rejects negative collapsed values instead of drawing misleading geometry', () => {
    render(
      <PieChart
        data={[{ date: new Date('2026-07-30T00:00:00Z'), values: [10, -1] }]}
        seriesNames={['positive', 'negative']}
        seriesColors={COLORS}
        aggregations={[AggregationType.SUM, AggregationType.SUM]}
      />,
    )

    expect(screen.getByText('Pie charts require non-negative values')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Pie chart' })).toBeNull()
  })
})
