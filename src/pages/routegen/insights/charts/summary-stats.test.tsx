import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { speak } from '@/test/speak'
import type { PeriodChange } from '../period-change'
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

it.each([
  AggregationType.PERCENTILE,
  AggregationType.TRIMMED_AVG,
  AggregationType.MODE,
  AggregationType.DISTINCT,
  AggregationType.STDDEV,
])("heads %s with the server's total, over its highest and lowest bucket", aggregation => {
  const { container } = render(
    <SummaryStats
      series={['purchase']}
      data={[40, 5, 90].map((value, day) => ({ date: new Date(Date.UTC(2026, 0, day + 1)), values: [value] }))}
      seriesColors={[]}
      aggregations={[aggregation]}
      totals={[12.5]}
    />,
  )
  expect(container.textContent).toBe('purchase12.50peak90 · floor5')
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
})

// Somebody does more in a week than in a day, while a price is the same in both.
it('names the bucket beside people and what each of them did, not beside an average of a property', () => {
  series([
    [AggregationType.UNIQUE_USERS, [10, 20]],
    [AggregationType.PER_USER_AVG, [2, 4]],
    [AggregationType.AVG, [30, 50]],
    [AggregationType.TOTAL, [5, 7]],
  ])
  const unitBeside = (headline: string) => screen.getByText(headline).nextElementSibling?.textContent
  expect(['15', '3', '40', '12'].map(unitBeside)).toEqual(['per week', 'per week', undefined, undefined])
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

// Whoever has only a link can't look on Insights for the rest of a name.
it('gives names on a page of their own a track as wide as on Insights', () => {
  const trackOf = (alone: boolean) => {
    const { container } = render(
      <SummaryStats
        compact
        alone={alone}
        showSeriesNames
        series={['Organic search', 'Organic social']}
        data={[]}
        seriesColors={[]}
        aggregations={[AggregationType.UNIQUE_USERS, AggregationType.UNIQUE_USERS]}
      />,
    )
    return container.querySelector<HTMLElement>('.grid')?.style.getPropertyValue('--track')
  }
  expect([trackOf(false), trackOf(true)]).toEqual(['8rem', '12rem'])
})

describe('of sessions', () => {
  const RATE = { kind: VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED, decimals: 1 }
  const DAYS = [[40], [Number.NaN], [10]]
  const averages = (totals?: (number | undefined)[], names = ['Bounce rate'], days = DAYS) => {
    render(
      <SummaryStats
        ofSessions
        series={names}
        data={days.map((values, day) => ({ date: new Date(Date.UTC(2026, 0, day + 1)), values }))}
        seriesColors={[]}
        aggregations={names.map(() => AggregationType.AVG)}
        totals={totals}
        valueFormat={RATE}
        showSeriesNames={names.length > 1}
      />,
    )
  }
  const beside = (text: string) => screen.getByText(text).nextElementSibling?.textContent

  it("heads an average with the range's own number, between its lowest and highest day", () => {
    averages([13])
    expect(screen.getByText('13.0%')).toBeTruthy()
    expect([beside('lowest'), beside('highest')]).toEqual(['10.0%', '40.0%'])
    expect(screen.queryByText('avg')).toBeNull()
  })

  it('says so where it can only average the days', () => {
    averages()
    expect(beside('25.0%')).toBe('avg')
  })

  it('says it of each split that has no number of its own', () => {
    averages(
      [13, undefined],
      ['iOS', 'Android'],
      [
        [40, 20],
        [10, 30],
      ],
    )
    expect([beside('13.0%'), beside('25.0%')]).toEqual([undefined, 'avg'])
  })

  it('leaves a count of them with the figures of any count', () => {
    render(
      <SummaryStats
        ofSessions
        series={['Sessions']}
        data={[3, 5].map((value, day) => ({ date: new Date(Date.UTC(2026, 0, day + 1)), values: [value] }))}
        seriesColors={[]}
        aggregations={[AggregationType.TOTAL]}
      />,
    )
    expect([beside('avg'), beside('peak')]).toEqual(['4', '5'])
    expect(screen.getByText('8').nextElementSibling).toBeNull()
  })
})

it('gives one series the whole row, and several a column each', () => {
  const draw = (series: string[]) =>
    render(
      <SummaryStats series={series} data={[]} seriesColors={[]} aggregations={series.map(() => AggregationType.SUM)} />,
    )
  const { unmount } = draw(['signup'])
  expect(screen.getByText('signup').closest('.col-span-full')).toBeTruthy()
  unmount()
  draw(['signup', 'purchase'])
  expect(screen.getByText('signup').closest('.col-span-full')).toBeNull()
})

describe('beside an earlier period', () => {
  const compared = (change: PeriodChange | undefined, days = 2, granularity = Granularity.DAY) => {
    const { container } = render(
      <SummaryStats
        series={['page_view']}
        data={Array.from({ length: days }, (_, day) => ({
          date: new Date(Date.UTC(2026, 0, day + 1)),
          values: [1 + 2 * (day % 2)],
        }))}
        seriesColors={[]}
        aggregations={[AggregationType.TOTAL]}
        granularity={granularity}
        comparedTo="vs prior 4w"
        change={change}
      />,
    )
    const line = [...container.querySelectorAll('p')].at(-1)
    const room = line?.querySelector('.inline-grid > .invisible')?.textContent
    const seen = line?.cloneNode(true) as HTMLElement
    for (const hidden of seen.querySelectorAll('.invisible')) hidden.remove()
    return { text: seen.textContent, room, height: line?.className }
  }

  it('ends with the change, and with what it is worth where that can be said', () => {
    const text = (change: PeriodChange) => compared(change).text
    expect(text({ percent: -30.4, word: 'chance' })).toBe('avg2 · peak3 · vs prior 4w −30%, could be chance')
    expect(text({ percent: 151, word: 'real' })).toBe('avg2 · peak3 · vs prior 4w +151%, likely real')
    expect(text({ percent: -30.4 })).toBe('avg2 · peak3 · vs prior 4w −30%')
  })

  it('has a decimal only below 10%', () => {
    const change = (percent: number) => compared({ percent }).text?.split('4w ')[1]
    expect([9.96, 9.94, -0.05, 0].map(change)).toEqual(['+10%', '+9.9%', '−0.1%', '0.0%'])
  })

  it('never says more than it has room for', () => {
    const change = (percent: number) => compared({ percent }).text?.split('4w ')[1]
    const changes = [999, 1000, 1e6, -100, -999, -1e6].map(change)
    expect(changes).toEqual(['+999%', '>999%', '>999%', '−100%', '−999%', '<−999%'])
  })

  it('wraps where its line is too long for the box', () => {
    compared({ percent: -30.4, word: 'chance' })
    expect(screen.getByText('avg').closest('.truncate')).toBeNull()
  })

  // The line has to break at the same place with and without it, whatever the width.
  it('has the same room before and after it is known, so nothing moves', () => {
    const [before, after] = [undefined, { percent: -30.4, word: 'real' as const }].map(change => compared(change, 15))
    expect([before.text, after.text]).toEqual(['avg2 · peak3', 'avg2 · peak3 · vs prior 4w −30%, likely real'])
    expect([before.room, after.room]).toEqual(Array(2).fill('vs prior 4w <−999%, could be chance'))
    expect(before.height).toBe(after.height)
  })

  it('has room for a word only where one can come', () => {
    expect(compared(undefined, 13).room).toBe('vs prior 4w <−999%')
    expect(compared(undefined, 15, Granularity.WEEK).room).toBe('vs prior 4w <−999%')
  })

  it('has room for the longer word, which is the other one in Chinese', () => {
    speak('zh')
    expect(compared(undefined, 15).room).toContain('真实变化')
  })

  it('says it in the language on screen', () => {
    speak('ru')
    expect(compared({ percent: -30.4 }).text).toContain('−30\u00a0%')
  })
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
  expect(monthly.textContent).toMatch(/ · trend−5% a month$/)
})

it('puts the growth before a change that is still to come, so it stays where it is', () => {
  const line = (change?: PeriodChange) => {
    const container = withTrends([trend({ growth: 0.0234 })], { comparedTo: 'vs prior 4w', change })
    const last = [...container.querySelectorAll('p')].at(-1)
    for (const held of last?.querySelectorAll('.invisible') ?? []) held.remove()
    return last?.textContent
  }
  expect(line()).toBe('avg2 · peak3 · trend+2.3% a week')
  expect(line({ percent: -30.4 })).toBe('avg2 · peak3 · trend+2.3% a week · vs prior 4w −30%')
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
