import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageDay } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { UsageChart } from './usage-chart'
import { buildUsageSeries, resolveUsageWindow, type UsageGranularity, usageSeriesColors } from './usage-helpers'

// happy-dom reports the container as 0x0, at which a chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 1000, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T14:20:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

const METERED_AT = new Date('2027-01-12T14:08:00Z')
const PERIOD = { from: new Date('2026-12-17'), to: new Date('2027-01-17'), label: 'Current period', unit: 'Period' }

const day = (date: string, projectId: string, eventCount: number) =>
  ({ day: timestampFromDate(new Date(date)), projectId, eventCount: BigInt(eventCount) }) as UsageDay
// Counted since October 30. The last two days are in the running period, and in two months.
const DAYS = [
  day('2026-10-30', 'web', 1000),
  day('2026-12-20', 'web', 1200),
  day('2027-01-12', 'web', 34),
  day('2027-01-12', 'ios', 300),
]
const NAMES: Record<string, string> = { web: 'Web shop', ios: 'iOS app' }

const chart = (granularity: UsageGranularity, { days = DAYS, meteredAt = METERED_AT } = {}) => {
  const { range, buckets } = resolveUsageWindow(180, PERIOD, granularity)
  const series = buildUsageSeries(days, range, id => NAMES[id], meteredAt, buckets)
  return (
    <StaticChartPreviewProvider>
      <UsageChart
        series={series}
        colors={usageSeriesColors(series.names)}
        granularity={granularity}
        buckets={buckets}
      />
    </StaticChartPreviewProvider>
  )
}
const draw = (...props: Parameters<typeof chart>) => render(chart(...props)).container

const withSpaces = (text: string | null | undefined) => text?.replaceAll('\u00a0', ' ')
const fillsIn = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.series-bar rect'), rect => ({
    x: Number.parseFloat(rect.getAttribute('x') ?? ''),
    fill: rect.getAttribute('fill'),
  }))
    .sort((a, b) => a.x - b.x)
    .map(({ fill }) => fill)

// The middle of a bar, counted from the left, or from the right where it is under 0.
const middleOf = (container: HTMLElement, index: number) => {
  const middles = Array.from(
    container.querySelectorAll('.series-bar rect'),
    rect => Number.parseFloat(rect.getAttribute('x') ?? '') + Number.parseFloat(rect.getAttribute('width') ?? '') / 2,
  )
  return [...new Set(middles)].sort((a, b) => a - b).at(index) ?? Number.NaN
}

const boxOver = async (container: HTMLElement, index: number) => {
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  const left = Number(/translate\(([\d.]+)/.exec(plot.getAttribute('transform') ?? '')?.[1])
  fireEvent.mouseMove(plot, { clientX: left + middleOf(container, index), clientY: 150 })
  const box = () => withSpaces(document.querySelector('[data-slot="tooltip-panel"]')?.textContent)
  await waitFor(() => expect(box()).toBeTruthy())
  return box()
}

describe('a long range by billing period', () => {
  it('has the days, the projects, the total and until when it counts in the box over the running one', async () => {
    expect(await boxOver(draw('period'), -1)).toBe(
      'Dec 17, 2026 – Jan 16, 2027Web shop1,234iOS app300Total1,534Still counting until Jan 16',
    )
  })

  it('says nothing of counting over one that is done', async () => {
    expect(await boxOver(draw('period'), 3)).toBe('Oct 17 – Nov 16, 2026Web shop1,000iOS app0Total1,000')
  })

  it('has no number, and so no total, for one that was over before the first counted day', async () => {
    expect(await boxOver(draw('period'), 2)).toBe('Sep 17 – Oct 16, 2026Web shop–iOS app–')
  })

  it('names bars by their first day on the axis, and the one under the pointer by both ends', async () => {
    const container = draw('period')
    for (const first of ['Jul 17', 'Sep 17', 'Nov 17']) expect(withSpaces(container.textContent)).toContain(first)
    await boxOver(container, -1)
    expect(withSpaces(container.textContent)).toContain('Dec 17 – Jan 16')
  })

  it('draws only the running one paler', () => {
    const [web, ios] = usageSeriesColors(['Web shop', 'iOS app']).map(({ line }) => line)
    const fills = fillsIn(draw('period'))
    expect(fills).toHaveLength(12)
    expect(new Set(fills.slice(0, 10))).toEqual(new Set([web, ios]))
    for (const fill of fills.slice(10)) expect([web, ios]).not.toContain(fill)
  })

  // The meter stopped in the one before the running one, which it never reached.
  it('says up to when a stopped meter counted, and has no number where it has not been', async () => {
    const behind = { meteredAt: new Date('2026-12-10T08:00:00Z') }
    expect(await boxOver(draw('period', behind), -2)).toBe(
      'Nov 17 – Dec 16, 2026Web shop0iOS app0Total0Counted until Dec 10, 2026, 08:00',
    )
    document.body.innerHTML = ''
    expect(await boxOver(draw('period', behind), -1)).toBe('Dec 17, 2026 – Jan 16, 2027Web shop–iOS app–')
  })
})

describe('a long range by month', () => {
  it('has the month over its projects, and until when the running one counts', async () => {
    expect(await boxOver(draw('month'), -1)).toBe('JanuaryWeb shop34iOS app300Total334Still counting until Jan 31')
  })

  it('has the year where it is another one', async () => {
    expect(await boxOver(draw('month'), -2)).toBe('December 2026Web shop1,200iOS app0Total1,200')
  })
})

describe('a range by day', () => {
  it('has the total of a day too, and nothing of counting', async () => {
    expect(await boxOver(draw('day'), -1)).toMatch(/^[^\d]*12[^\d]*Web shop34iOS app300Total334$/)
  })

  it('draws every day in full', () => {
    expect(new Set(fillsIn(draw('day'))).size).toBe(2)
  })

  // Upstream grows a bar only in a group that was there before it. Without these the paler one stands at once, beside
  // eleven that still grow, whenever days give way to months.
  it('keeps an empty group for the paler bars of each project', () => {
    const groups = Array.from(draw('day').querySelectorAll('.series-bar'), group => group.childElementCount)
    expect(groups).toEqual([180, 0, 180, 0])
  })
})

// By their classes, as happy-dom has no layers. One of an element around it can be about it: [&_[data-x]]:z-40.
const layerOf = (element: Element) => {
  for (let around = element.parentElement; around; around = around.parentElement) {
    for (const name of around.classList) {
      const [, selector, layer] = /^\[&_(.+)\]:z-(\d+)$/.exec(name) ?? []
      if (selector && element.matches(selector)) return Number(layer)
    }
  }
  return Number(/(?:^| )z-(\d+)/.exec(element.className)?.[1])
}

// With six projects or more the box reaches down to the date, which would hide its total.
it('has the box over the date under the bars', async () => {
  const container = draw('period')
  await boxOver(container, -1)
  const date = container.querySelector('[data-date-pill]') as Element
  expect(withSpaces(date.textContent)).toContain('Dec 17 – Jan 16')
  expect(layerOf(date)).toBeLessThan(layerOf(container.querySelector('[data-slot="tooltip-panel"]') as Element))
})

it('stays up when other bars take the place of the one under the pointer', async () => {
  const { container, rerender } = render(chart('period'))
  await boxOver(container, -1)
  rerender(chart('month'))
  expect(container.querySelectorAll('.series-bar rect')).toHaveLength(12)
})

it('has no total of a single project, which would say the same twice', async () => {
  const box = await boxOver(draw('period', { days: DAYS.slice(0, 3) }), -1)
  expect(box).toBe('Dec 17, 2026 – Jan 16, 2027Web shop1,234Still counting until Jan 16')
})
