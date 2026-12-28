import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { speak } from '@/test/speak'
import type { Trend } from '../trend'
import type { ValueFormat } from '../value-format'
import { SummaryStats } from './summary-stats'

const legend = (values: number[], valueFormat?: ValueFormat) =>
  render(
    <SummaryStats
      series={['page_view']}
      data={values.map((value, day) => ({ date: new Date(Date.UTC(2026, 0, day + 1)), values: [value] }))}
      seriesColors={[]}
      aggregations={[AggregationType.TOTAL]}
      valueFormat={valueFormat}
    />,
  )

const averageText = () => screen.getByText('avg').nextElementSibling?.textContent

it('rounds a Plain average of counts to a whole count', () => {
  legend([1, 2])
  expect(averageText()).toBe('2')
})

it("leaves a formula's average unrounded, and heads it with the formula's total", () => {
  render(
    <SummaryStats
      series={['Rate']}
      data={[0.1, 0.3].map((value, day) => ({ date: new Date(Date.UTC(2026, 0, day + 1)), values: [value] }))}
      seriesColors={[]}
      aggregations={[AggregationType.TOTAL]}
      totals={[0.25]}
    />,
  )
  expect(averageText()).toBe('0.2')
  expect(screen.getByText('0.25')).toBeTruthy()
})

it("reads a formula's buckets with no value as nothing, not as zeros", () => {
  render(
    <SummaryStats
      series={['Rate']}
      data={[0.2, Number.NaN, 0.4].map((value, day) => ({
        date: new Date(Date.UTC(2026, 0, day + 1)),
        values: [value],
      }))}
      seriesColors={[]}
      aggregations={[AggregationType.TOTAL]}
      totals={[0.3]}
    />,
  )
  expect(averageText()).toBe('0.3')
  expect(screen.getByText('peak').nextElementSibling?.textContent).toBe('0.4')
})

it('leaves a Percent average to its own precision', () => {
  legend([0.25, 0.5], { kind: VisualizationOptions_YAxisFormat.PERCENT })
  expect(averageText()).toBe('37.5%')
})

const series = (columns: [AggregationType, number[]][], showSeriesNames = false) =>
  render(
    <SummaryStats
      series={columns.map((_, si) => `series ${si}`)}
      data={columns[0][1].map((_, day) => ({
        date: new Date(Date.UTC(2026, 0, day + 1)),
        values: columns.map(([, values]) => values[day]),
      }))}
      seriesColors={[]}
      aggregations={columns.map(([aggregation]) => aggregation)}
      showSeriesNames={showSeriesNames}
      granularity={Granularity.WEEK}
    />,
  )

it('prints people per bucket whole beside an average that is not', () => {
  series([
    [AggregationType.UNIQUE_USERS, [193, 993, 250]],
    [AggregationType.PER_USER_AVG, [2, 3, 3]],
  ])
  expect(screen.getByText('479')).toBeTruthy()
  expect(screen.getByText('2.67')).toBeTruthy()
  expect(screen.getAllByText('per week')).toHaveLength(1)
})

it('names the bucket beside each split of people per bucket', () => {
  series(
    [
      [AggregationType.UNIQUE_USERS, [10, 20]],
      [AggregationType.UNIQUE_USERS, [4, 5]],
    ],
    true,
  )
  expect(screen.getAllByText('per week')).toHaveLength(2)
})

it('gives a name beside a longer value a wider track', () => {
  const named = (value: number) => {
    const { container } = render(
      <SummaryStats
        series={['toys']}
        data={[{ date: new Date(Date.UTC(2026, 0, 1)), values: [value] }]}
        seriesColors={[]}
        aggregations={[AggregationType.TOTAL]}
        valueFormat={{ kind: VisualizationOptions_YAxisFormat.CURRENCY_USD }}
        compact
        showSeriesNames
      />,
    )
    const legend = container.querySelector<HTMLElement>('.grid')
    return [legend?.querySelector('.tabular-nums')?.textContent, legend?.style.getPropertyValue('--track')]
  }
  expect(named(49_712)).toEqual(['$49.7K', '8rem'])
  speak('ru')
  expect(named(49_712)).toEqual(['49,7\u00a0тыс.\u00a0$', '9.5rem'])
  speak('zh')
  expect(named(123_456)).toEqual(['US$12.3万', '8.5rem'])
})

const trend = (found: Partial<Trend>): Trend => ({
  from: new Date(Date.UTC(2026, 0, 1)),
  to: new Date(Date.UTC(2026, 0, 2)),
  start: 1,
  end: 3,
  clear: true,
  ...found,
})
const withTrends = (trends: (Trend | undefined)[], props: Partial<ComponentProps<typeof SummaryStats>> = {}) =>
  render(
    <SummaryStats
      series={trends.map((_, si) => `series ${si}`)}
      data={[1, 3].map((value, day) => ({
        date: new Date(Date.UTC(2026, 0, day + 1)),
        values: trends.map(() => value),
      }))}
      seriesColors={[]}
      aggregations={trends.map(() => AggregationType.TOTAL)}
      granularity={Granularity.DAY}
      trends={trends}
      compact
      {...props}
    />,
  ).container

it('puts the growth last of the small figures', () => {
  expect(withTrends([trend({ growth: 0.0234 })]).textContent).toMatch(/avg2 · peak3 · trend\+2\.3% a week$/)
  const monthly = withTrends([trend({ growth: -0.05 })], { granularity: Granularity.MONTH })
  expect(monthly.textContent).toMatch(/ · trend-5% a month$/)
})

it('says so where there is no clear trend, whatever its line grows', () => {
  expect(withTrends([trend({ clear: false, growth: 0.0234 })]).textContent).toMatch(/peak3 · no clear trend$/)
})

it('leaves the growth out where a line has none, and where a series has no line', () => {
  expect(withTrends([trend({ start: -1 })]).textContent).toMatch(/avg2 · peak3$/)
  expect(withTrends([undefined]).textContent).toMatch(/avg2 · peak3$/)
})

it('puts the growth beside each name, in columns as wide as both where two of them fit', () => {
  const trends = [trend({ growth: 0.1 }), trend({ clear: false }), undefined]
  const named = withTrends(trends, { showSeriesNames: true })
  expect(named.textContent).toBe('4series 0+10% a week4series 1no clear trend4series 2')

  const track = (legend: Element, name: string) =>
    Number.parseFloat(legend.querySelector<HTMLElement>('.grid')?.style.getPropertyValue(name) ?? '')
  expect(track(named, '--growth-track') - track(named, '--track')).toBeGreaterThan(4)
  expect(named.querySelector('.grid')?.className).toContain('--growth-track')
  // In a narrower tile they are what they are without a growth.
  const without = withTrends([undefined], { showSeriesNames: true })
  expect(track(named, '--track')).toBe(track(without, '--track'))
  expect(without.querySelector('.grid')?.className).not.toContain('--growth-track')
})
