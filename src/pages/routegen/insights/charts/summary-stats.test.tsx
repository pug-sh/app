import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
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
