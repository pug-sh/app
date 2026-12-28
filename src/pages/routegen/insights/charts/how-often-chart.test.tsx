import { create } from '@bufbuild/protobuf'
import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  HowOftenResultSchema,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { getSeriesColor } from '@/lib/event-colors'
import { type HowOftenAnswer, SUMS, TIMES } from '@/test/how-often-answers'
import { sentence } from '@/test/sentence'
import type { ValueFormat } from '../value-format'
import { axisLabelWidth } from './helpers'
import { HowOftenChart } from './how-often-chart'

const size = vi.hoisted(() => ({ width: 800, height: 290 }))
afterEach(() => {
  size.width = 800
})

// happy-dom reports every element as 0x0, and an unsized chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) => children(size),
}))

// Stands in for upstream's, which opens under a real pointer only: what it would hold over the second bar.
vi.mock('@/components/charts/tooltip', () => ({
  ChartTooltip: ({ content }: { content: (hover: { point: object; index: number }) => ReactNode }) => (
    <foreignObject data-testid="hover">{content({ point: {}, index: 1 })}</foreignObject>
  ),
}))

const PURCHASES = { insightType: InsightType.HOW_OFTEN, events: [{ event: { kind: 'purchase' } }] }
const SPENT = {
  insightType: InsightType.HOW_OFTEN,
  events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
}

const draw = (answer: HowOftenAnswer, spec: object = PURCHASES, valueFormat?: ValueFormat) =>
  render(
    <HowOftenChart
      result={create(HowOftenResultSchema, answer)}
      spec={create(InsightQuerySpecSchema, spec)}
      valueFormat={valueFormat}
    />,
  ).container

const barsOf = (container: HTMLElement) => [
  ...container.querySelectorAll(`rect[fill="${getSeriesColor('purchase').line}"]`),
]

const labelsOf = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('div[style*="bottom: 12px"]')].map(({ style, textContent }) => ({
    text: textContent ?? '',
    x: Number.parseFloat(style.left),
  }))

const peopleOnAxis = (container: HTMLElement) =>
  [...container.querySelectorAll('div.absolute.overflow-hidden span')].map(({ textContent }) => textContent)

describe('the bars of how often', () => {
  it('are one for each range, in the colour of the event', () => {
    expect(barsOf(draw(TIMES))).toHaveLength(7)
  })

  it('say under each what it holds, and what they count', () => {
    const container = draw(TIMES)
    expect(labelsOf(container).map(({ text }) => text)).toEqual(['1', '2', '3', '4–5', '6–10', '11–20', '21–50'])
    expect(screen.getByText('times in this period')).toBeTruthy()
  })

  it('name the property they add up, in the format of the tile', () => {
    const container = draw(SUMS, SPENT, { kind: VisualizationOptions_YAxisFormat.CURRENCY_USD })
    expect(labelsOf(container).at(1)?.text).toBe('$0–$20')
    expect(screen.getByText(sentence('sum of amount in this period'))).toBeTruthy()
  })

  it.each([240, 330, 420])('leave out labels that would touch in %i px', width => {
    size.width = width
    const labels = labelsOf(draw(SUMS, SPENT))
    expect(labels.length).toBeGreaterThan(1)
    for (const [i, { text, x }] of labels.slice(1).entries()) {
      const room = (axisLabelWidth(labels[i].text) + axisLabelWidth(text)) / 2
      expect(x - labels[i].x).toBeGreaterThan(room)
    }
  })

  // On a phone, where the widest label of all has room for two.
  it('label more of fifteen ranges than the longest of them would let', () => {
    size.width = 324
    const ends = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000]
    const ranges = [0, ...ends].map((end, i) => ({ from: end + 1, to: ends[i], personCount: 15n - BigInt(i) }))
    const labels = labelsOf(draw({ ...TIMES, ranges })).map(({ text }) => text)
    expect(labels).toEqual(['1', '11–20', '501–1,000'])
  })

  it('stay narrow when there are few of them', () => {
    const [only, ...others] = barsOf(draw({ personCount: 3n, mean: 1, median: 1, ranges: [TIMES.ranges![0]] }))
    expect(others).toEqual([])
    expect(Number.parseFloat(only.getAttribute('width') ?? '')).toBeCloseTo(120)
  })

  it('have a label right above the tallest', () => {
    const container = draw({ ...TIMES, ranges: [{ from: 1, to: 1, personCount: 650n }, ...TIMES.ranges!.slice(1)] })
    expect(peopleOnAxis(container).at(-1)).toBe('700')
  })

  it.each([1n, 2n, 3n])('count %i people in whole ones', personCount => {
    const container = draw({ personCount, mean: 1, median: 1, ranges: [{ from: 1, to: 1, personCount }] })
    expect(peopleOnAxis(container)).toEqual(
      Array.from({ length: Number(personCount) + 1 }, (_, people) => String(people)),
    )
  })
})

it('has its figures whole, however narrow it is', () => {
  draw(TIMES)
  expect(screen.getByText('median').closest('.truncate')).toBeNull()
})

it('names the range, its people and their share over a bar', () => {
  draw(TIMES)
  const hover = within(screen.getByTestId('hover'))
  expect(hover.getByText('2 times')).toBeTruthy()
  expect(hover.getByText('People').nextSibling?.textContent).toBe('520')
  expect(hover.getByText('Share').nextSibling?.textContent).toBe('25.0%')
})

it('never reads a few people as none', () => {
  draw({ ...TIMES, personCount: 48_210n, ranges: [TIMES.ranges![0], { from: 2, to: 2, personCount: 12n }] })
  expect(within(screen.getByTestId('hover')).getByText('Share').nextSibling?.textContent).toBe('<0.1%')
})

it('is a table to a screen reader, with every range in it', () => {
  draw(TIMES)
  const rows = within(screen.getByRole('table')).getAllByRole('row')
  expect(rows.map(row => [...row.children].map(({ textContent }) => textContent))).toEqual([
    ['Times', 'People', 'Share'],
    ['1 time', '790', '38.0%'],
    ['2 times', '520', '25.0%'],
    ['3 times', '249', '12.0%'],
    ['4–5 times', '270', '13.0%'],
    ['6–10 times', '145', '7.0%'],
    ['11–20 times', '63', '3.0%'],
    ['21–50 times', '42', '2.0%'],
  ])
})
