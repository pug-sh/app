import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { type Goal, RATE_FORMAT } from '../analysis'
import { BarChart } from './bar-chart'
import { CHART_MARGIN } from './common'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const size = vi.hoisted(() => ({ width: 800 }))
afterEach(() => {
  size.width = 800
  document.documentElement.style.fontSize = ''
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: size.width, height: 300 }),
}))

const COLOR: SeriesColor = { line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }
const daily = (...values: number[][]): ChartPoint[] =>
  values.map((row, i) => ({ date: new Date(Date.UTC(2026, 6, 1 + i)), values: row }))

const draw = (Chart: typeof LineChart | typeof BarChart, data: ChartPoint[], goals: Goal[], props = {}) => {
  const { container } = render(
    <Chart
      data={data}
      seriesNames={data[0].values.map(String)}
      seriesColors={data[0].values.map(() => COLOR)}
      granularity={Granularity.DAY}
      timeZone="UTC"
      goals={goals}
      {...props}
    />,
  )
  const plot = container.querySelector('svg > g[transform^="translate("]')?.getAttribute('transform')
  const width = size.width - Number(plot?.match(/translate\(([\d.]+)/)?.[1]) - CHART_MARGIN.right
  const at = (el: Element) => (el.getAttribute('transform')?.match(/[\d.-]+/g) ?? []).map(Number)
  return {
    container,
    width,
    lines: Array.from(container.querySelectorAll('.goal-lines > line'), line => Number(line.getAttribute('y1'))),
    labels: Array.from(container.querySelectorAll('.goal-lines > g'), label => ({
      text: label.textContent,
      left: at(label)[0],
      y: at(label)[1],
      right: at(label)[0] + Number(label.querySelector('rect')?.getAttribute('width')),
    })),
  }
}

it('draws each goal at its height, labelled on its line', () => {
  const { lines, labels } = draw(LineChart, daily([10], [10], [10]), [
    { value: 40, label: 'Plan' },
    { value: 20, label: '' },
  ])
  expect(labels.map(({ text, left }) => [text, left])).toEqual([
    ['Plan · 40', 0],
    ['20', 0],
  ])
  expect(labels.map(label => label.y)).toEqual(lines)
  expect(lines[0]).toBeLessThan(lines[1])
})

it('moves a label along its line to where no series runs under it', () => {
  const falling = daily([40], [40], [5], [5], [5], [5])
  const { width, labels } = draw(LineChart, falling, [{ value: 40, label: 'Plan' }])
  expect(labels[0].left).toBeGreaterThanOrEqual((2 / 5) * width)

  const bars = draw(BarChart, falling, [{ value: 40, label: 'Plan' }])
  // Past the second bar, 56 px in the middle of its sixth.
  expect(bars.labels[0].left).toBeGreaterThanOrEqual((1.5 / 6) * bars.width + 28)
})

it('keeps a label at the left end when the series leave it no room', () => {
  const { labels } = draw(LineChart, daily([0], [40], [0], [40], [0], [40], [0], [40], [0], [40], [0]), [
    { value: 20, label: 'Plan' },
  ])
  expect(labels[0].left).toBe(0)
})

it('never lays one label over another, and cuts a long one short of its value', () => {
  size.width = 400
  const { width, labels } = draw(LineChart, daily([10], [10]), [
    { value: 40, label: 'A goal with a name of forty characters..' },
    { value: 39, label: 'Next to it' },
  ])
  expect(labels[1].left).toBeGreaterThanOrEqual(labels[0].right)
  expect(labels[0].text).toMatch(/^A goal.*… · 40$/)
  expect(labels[0].right).toBeLessThanOrEqual(width)
})

it('leaves a goal outside a percent stack out of it, and its axis from 0 to 100%', () => {
  const goals = [
    { value: 0.5, label: '' },
    { value: 1.5, label: '' },
    { value: -5, label: '' },
  ]
  const { container, labels } = draw(BarChart, daily([1, 3], [2, 2]), goals, { stacked: true, percentStack: true })
  expect(labels.map(label => label.text)).toEqual(['50%'])
  expect(container.textContent).not.toContain('-100%')
})

it('fits the long names of two close goals side by side', () => {
  size.width = 400
  const { width, labels } = draw(LineChart, daily([10], [10]), [
    { value: 40, label: 'A goal with a name of forty characters..' },
    { value: 39, label: 'And one more with a name just as long...' },
  ])
  expect(labels.map(label => label.text)).toEqual([
    expect.stringMatching(/^A goal.*… · 40$/),
    expect.stringMatching(/^And.*… · 39$/),
  ])
  expect(labels[1].left).toBeGreaterThanOrEqual(labels[0].right)
  expect(labels[1].right).toBeLessThanOrEqual(width + 8)
})

it('puts a label in the space beside a wide bar, not on it', () => {
  // Three buckets, each a 56 px bar in the middle of its third of the plot. The label is too wide to go before the first.
  const { width, labels } = draw(BarChart, daily([40], [40], [40]), [{ value: 30, label: 'Monthly plan' }])
  expect(labels[0].left).toBeCloseTo(width / 6 + 28 + 8)
})

it('puts a label right beside the bars of a day side by side', () => {
  // Only the first day's reach the goal, and before them there is no room.
  const days = daily([40, 40, 40, 40], [5, 5, 5, 5], [5, 5, 5, 5], [5, 5, 5, 5])
  const { container, labels } = draw(BarChart, days, [{ value: 30, label: 'Plan' }])
  const last = container.querySelectorAll('.series-bar')[3].querySelector('rect')
  const apart = labels[0].left - Number(last?.getAttribute('x')) - Number(last?.getAttribute('width'))
  expect(apart).toBeGreaterThanOrEqual(8)
  expect(apart).toBeLessThan(9)
})

it('draws each goal on the row its value has on the axis', () => {
  const { container, lines } = draw(LineChart, daily([10], [10], [10]), [
    { value: 40, label: 'Plan' },
    { value: 20, label: '' },
  ])
  const rows = Array.from(container.querySelectorAll('g.chart-grid line'), row => Number(row.getAttribute('y1')))
  const [top, bottom] = [Math.min(...rows), Math.max(...rows)]
  expect(bottom).toBeGreaterThan(top)
  expect(lines).toEqual([top, (top + bottom) / 2])
})

it('clears the whole of a stack, not its tallest bar', () => {
  const stacks = daily([20, 20], [20, 20], [20, 20], [20, 20], [1, 1], [1, 1], [1, 1], [1, 1])
  const { width, labels } = draw(BarChart, stacks, [{ value: 30, label: 'Plan' }], { stacked: true })
  expect(labels[0].left).toBeGreaterThanOrEqual((3.5 / 8) * width + 28)
})

it('takes in every goal, whatever their order, and one below zero', () => {
  const { lines, labels } = draw(LineChart, daily([10], [10], [10]), [
    { value: 20, label: '' },
    { value: 40, label: '' },
    { value: -30, label: '' },
  ])
  expect(labels.map(label => label.text)).toEqual(['20', '40', '-30'])
  expect(lines).toHaveLength(3)
})

it('clears every line, not only the first', () => {
  // The second line runs at the goal for the first four buckets.
  const two = daily([5, 40], [5, 40], [5, 40], [5, 40], [5, 5], [5, 5], [5, 5], [5, 5])
  const { width, labels } = draw(LineChart, two, [{ value: 40, label: '' }])
  expect(labels[0].left).toBeGreaterThanOrEqual((3 / 7) * width)
})

it('keeps labels apart at the left end too', () => {
  const zigzag = daily([0], [40], [0], [40], [0], [40], [0], [40], [0], [40], [0])
  const { labels } = draw(LineChart, zigzag, [
    { value: 20, label: 'Plan' },
    { value: 21, label: 'Next' },
  ])
  expect(labels[0].left).toBe(0)
  expect(labels[1].left).toBeGreaterThanOrEqual(labels[0].right)
})

it('keeps labels apart at a larger browser font size, whose text is taller', () => {
  const goals = [
    { value: 40, label: '' },
    { value: 37, label: '' },
  ]
  const data = daily([1], [1], [1])
  const { labels } = draw(LineChart, data, goals)
  const apart = labels[1].y - labels[0].y
  expect(apart).toBeGreaterThan(16)
  expect(apart).toBeLessThan(32)
  expect(labels[1].left).toBe(0)

  document.documentElement.style.fontSize = '32px'
  const larger = draw(LineChart, data, goals).labels
  expect(larger[1].left).toBeGreaterThanOrEqual(larger[0].right)
})

it('prints a goal in full', () => {
  const { labels } = draw(LineChart, daily([10], [10], [10]), [{ value: 27_412, label: '' }])
  expect(labels[0].text).toBe('27,412')
})

it.each([
  [0.28, '28%'],
  [0.285, '28.5%'],
])('prints a goal for a rate as it was typed: %d', (value, text) => {
  const { labels } = draw(LineChart, daily([0.2], [0.3], [0.2]), [{ value, label: '' }], { valueFormat: RATE_FORMAT })
  expect(labels[0].text).toBe(text)
})

it('moves the axis with a goal that is edited', () => {
  const data = daily([10], [10], [10])
  const names = ['a']
  const colors = [COLOR]
  const chart = (goals: Goal[]) => (
    <LineChart
      data={data}
      seriesNames={names}
      seriesColors={colors}
      granularity={Granularity.DAY}
      timeZone="UTC"
      goals={goals}
    />
  )
  const { container, rerender } = render(chart([{ value: 20, label: '' }]))
  rerender(chart([{ value: 400, label: '' }]))
  expect(container.querySelector('.goal-lines')?.textContent).toBe('400')
})

it('leaves out a label that has no room even beside the others', () => {
  size.width = 220
  const { width, lines, labels } = draw(LineChart, daily([10], [10]), [
    { value: 40, label: 'First goal' },
    { value: 39, label: 'Second goal' },
    { value: 38, label: 'Third goal' },
  ])
  expect(lines).toHaveLength(3)
  expect(labels.length).toBeLessThan(3)
  for (const label of labels) expect(label.right).toBeLessThanOrEqual(width + 8)
})
