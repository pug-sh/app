import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { BarChart } from './bar-chart'

// happy-dom reports the container as 0x0, at which a chart draws no bars at all.
const size = { width: 0, height: 300 }
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size),
}))

// About as wide as in a tile half as wide as a dashboard, and as on the Insights page.
const HALF = 420
const WHOLE = 900

// How a chart's bars lie, in px: how far it is from one day to the next, how wide a bar is, and how much is free between
// two bars of a day and between two days.
const layOut = (count: number, days: number, width: number, stacked = false) => {
  size.width = width
  const names = Array.from({ length: count }, (_, i) => `Plan ${i}`)
  const { container } = render(
    <BarChart
      data={Array.from({ length: days }, (_, i) => ({
        date: new Date(Date.UTC(2026, 6, 1 + i)),
        values: names.map((_, si) => 10 + si),
      }))}
      seriesNames={names}
      seriesColors={names.map(() => ({ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }))}
      granularity={Granularity.DAY}
      timeZone="UTC"
      stacked={stacked}
    />,
  )
  const series = Array.from(container.querySelectorAll('.series-bar'), group =>
    Array.from(group.querySelectorAll('rect'), rect => {
      const [left, wide] = ['x', 'width'].map(name => Number(rect.getAttribute(name)))
      return { left, right: left + wide }
    }),
  )
  const [first, second = first] = series
  const nextDay = first[1]?.left
  return {
    day: nextDay - first[0].left,
    bar: first[0].right - first[0].left,
    apart: second[0].left - first[0].right,
    betweenDays: nextDay - series[count - 1][0].right,
  }
}

describe('the bars of a day side by side', () => {
  it.each([
    ['2 bars, 7 days', 2, 7, WHOLE],
    ['4 bars, 15 days', 4, 15, WHOLE],
    ['4 bars, 30 days', 4, 30, WHOLE],
    ['7 bars, 14 days', 7, 14, WHOLE],
    ['4 bars, 15 days in half the room', 4, 15, HALF],
    ['2 bars, 30 days in half the room', 2, 30, HALF],
    ['4 bars, 30 days in half the room', 4, 30, HALF],
  ])('leave a fifth of the day free, and less between each other: %s', (_, count, days, width) => {
    const { day, apart, betweenDays } = layOut(count, days, width)
    expect(betweenDays).toBeCloseTo(day / 5)
    expect(apart).toBeLessThan(betweenDays)
    expect(apart).toBeLessThan(2.01)
  })

  // The narrower the days.
  it('come closer first, then get thinner, and stay 2 px wide', () => {
    const roomy = layOut(4, 15, WHOLE)
    expect(roomy.apart).toBeCloseTo(2)
    expect(roomy.bar).toBeGreaterThan(4)

    const closer = layOut(4, 15, HALF)
    expect(closer.apart).toBeGreaterThan(1)
    expect(closer.apart).toBeLessThan(2)
    expect(closer.bar).toBeCloseTo(4)

    const thinner = layOut(4, 20, HALF)
    expect(thinner.apart).toBeCloseTo(1)
    expect(thinner.bar).toBeGreaterThan(2)
    expect(thinner.bar).toBeLessThan(4)

    const least = layOut(8, 30, HALF)
    expect(least.apart).toBeCloseTo(0)
    expect(least.bar).toBeCloseTo(2)
  })

  it('have the whole plot when there is one day, and are 56 px wide at most', () => {
    const { bar, apart } = layOut(4, 1, WHOLE)
    expect(bar).toBe(56)
    expect(apart).toBeCloseTo(2)
  })
})

it.each([
  ['a lone bar', 1, false],
  ['a stack', 4, true],
])('%s fills its day as upstream has it, up to 56 px', (_, count, stacked) => {
  const narrow = layOut(count, 30, HALF, stacked)
  expect(narrow.bar).toBeCloseTo(narrow.day * 0.88)
  expect(layOut(count, 5, WHOLE, stacked).bar).toBe(56)
})
