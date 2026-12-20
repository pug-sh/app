import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { SummaryStats } from './summary-stats'

const legend = (values: number[], valueFormat?: VisualizationOptions_YAxisFormat) =>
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

it('leaves a Percent average to its own precision', () => {
  legend([0.25, 0.5], VisualizationOptions_YAxisFormat.PERCENT)
  expect(averageText()).toBe('37.5%')
})
