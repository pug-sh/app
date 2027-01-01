import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render, screen, within } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity, NewAndLostResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { useChartStable } from '@/components/charts/chart-context'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { contrast } from '@/lib/color/contrast'
import { fromHex } from '@/lib/color/oklch'
import { answerWith, type NewAndLostAnswer, periodFrom, WEEKS } from '@/test/new-and-lost-answers'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'
import { NewAndLostChart } from './new-and-lost-chart'

const { DAY, WEEK, MONTH } = Granularity

// happy-dom reports every element as 0x0, and an unsized chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 320 }),
}))

// Stands in for upstream's, which opens under a real pointer only: what it would hold over each bar.
vi.mock('@/components/charts/tooltip', () => ({
  ChartTooltip: ({ content }: { content: (hover: { point: object }) => ReactNode }) =>
    useChartStable().data.map((point, i) => (
      <foreignObject key={i} data-testid="hover">
        {content({ point })}
      </foreignObject>
    )),
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

type Props = { name?: string; ofAnyEvent?: boolean; compact?: boolean }
// At rest, since its bars grow from nothing.
const chart = (answer: NewAndLostAnswer = WEEKS, props: Props = {}) => (
  <StaticChartPreviewProvider>
    <NewAndLostChart
      result={create(NewAndLostResultSchema, answer)}
      name=""
      ofAnyEvent
      timeZone="UTC"
      countedAt={new Date('2026-12-23T12:00:00Z')}
      {...props}
    />
  </StaticChartPreviewProvider>
)
const draw = (...answer: Parameters<typeof chart>) => render(chart(...answer)).container

const weeks = (...counts: Parameters<typeof periodFrom>[1][]) =>
  answerWith(
    WEEK,
    counts.map((each, i) => periodFrom(new Date(Date.UTC(2026, 10, 1 + 7 * i)).toISOString(), each)),
  )

type Box = { x: number; top: number; height: number; fill: string }
const px = (rect: Element, name: string) => Number.parseFloat(rect.getAttribute(name) ?? '')
/** The bars of each group from the line up, and last those under it, from left to right. */
const groupsOf = (container: HTMLElement): Box[][] => {
  const byFill = [...container.querySelectorAll('.series-bar')].map(group =>
    [...group.querySelectorAll('rect')].map(rect => ({
      x: px(rect, 'x'),
      top: px(rect, 'y'),
      height: px(rect, 'height'),
      fill: rect.getAttribute('fill') ?? '',
    })),
  )
  // One in the full colour and one for the bar that isn't over.
  return Array.from({ length: byFill.length / 2 }, (_, i) => [...byFill[2 * i], ...byFill[2 * i + 1]])
}
const zeroLine = (container: HTMLElement) =>
  Number(container.querySelector('line[stroke*="var(--foreground) 45%"]')?.getAttribute('y1'))
const peopleOnAxis = (container: HTMLElement) =>
  [...container.querySelectorAll('div.absolute.overflow-hidden span')].map(({ textContent }) => textContent)
const textOf = (element: Element | null) => element?.textContent?.replaceAll('\u00a0', ' ')

describe('the bars of new and lost', () => {
  it('stack who came and who stayed on the line, and hang who was lost from it', () => {
    const container = draw()
    const zero = zeroLine(container)
    const [newcomers, returned, stayed, lost] = groupsOf(container)
    for (const group of [newcomers, returned, stayed]) {
      expect(group).toHaveLength(4)
      for (const { top, height } of group) expect(top + height).toBeLessThanOrEqual(zero + 0.01)
    }
    for (const [i, { top }] of newcomers.entries()) {
      expect(returned[i].top).toBeLessThan(top)
      expect(stayed[i].top).toBeLessThan(returned[i].top)
    }
    for (const { top } of lost) expect(top).toBeGreaterThanOrEqual(zero - 0.01)
    // 300 of 1,200, but for the 1 px between two parts.
    expect(lost[2].height / stayed[2].height).toBeCloseTo(0.25, 1)
  })

  it('draw nobody as lost in the week that is not over', () => {
    expect(groupsOf(draw())[3]).toHaveLength(3)
  })

  it('are paler in the week that is not over', () => {
    const ground = getDefaultStore().get(compiledThemeAtom).tokens.background
    const strength = ({ fill }: Box) => contrast(fromHex(fill), ground)
    for (const group of groupsOf(draw()).slice(0, 3)) {
      const [first, second, third, running] = group.map(strength)
      expect([second, third]).toEqual([first, first])
      expect(running).toBeLessThan(first)
    }
  })

  it('are all in full once every week is over', () => {
    const colorsOf = (container: HTMLElement) => groupsOf(container).map(group => group.map(({ fill }) => fill))
    const full = colorsOf(draw()).map(([first]) => first)
    const over = draw(weeks([5, 1, 20, 4], [3, 1, 18, 6]))
    expect(colorsOf(over)).toEqual(full.map(fill => [fill, fill]))
  })

  it('have four colours', () => {
    const fills = groupsOf(draw()).map(([{ fill }]) => fill)
    expect(new Set(fills).size).toBe(4)
  })

  it('leave a gap where nobody was there, as wide as a week', () => {
    const container = draw(weeks([5, 0, 20, 4], [0, 0, 0, 25], [3, 6, 0, 0]))
    const [newcomers, , stayed, lost] = groupsOf(container)
    expect(newcomers[2].x - newcomers[1].x).toBeCloseTo(newcomers[1].x - newcomers[0].x)
    expect([newcomers, stayed].map(group => group[1].height)).toEqual([0, 0])
    expect(lost[1].height).toBeGreaterThan(0)
  })

  it('count a few people in whole ones, below the line too', () => {
    expect(peopleOnAxis(draw(weeks([1, 0, 1, 0], [0, 0, 1, 1])))).toEqual(['1', '0', '1', '2'])
  })
})

describe('what stands over the bars', () => {
  it('is how the last full week went, with the four numbers', () => {
    draw()
    expect(screen.getByText('+260', { selector: 'p' })).toBeTruthy()
    expect(screen.getByText(sentence('people in the last full week · 1.9 came for each one lost'))).toBeTruthy()
    const key = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(key.map(textOf)).toEqual(['500 New', '60 Back after a break', '1,200 Stayed', '300 Lost'])
  })

  it('is shorter on a tile', () => {
    draw(WEEKS, { compact: true })
    expect(screen.getByText('people in the last full week')).toBeTruthy()
    expect(screen.queryByText(/came for each one lost/)).toBeNull()
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(4)
  })
})

it('says what the next answer says on a page that a browser has translated', () => {
  const { container, rerender } = render(chart())
  translatePage(container)
  rerender(chart(answerWith(MONTH, [periodFrom('2026-11-01T00:00:00Z', [40, 6, 900, 100])])))
  expect(screen.getByText('−54', { selector: 'p' })).toBeTruthy()
  expect(screen.getByText(sentence('people in the last full month · 0.46 came for each one lost'))).toBeTruthy()
})

describe('the hover', () => {
  const hoverOver = (index: number, answer?: NewAndLostAnswer) => {
    draw(answer)
    return screen.getAllByTestId('hover')[index]
  }

  it('names the days of the week over its numbers', () => {
    const hover = hoverOver(2)
    expect(within(hover).getByText('Dec 13 – Dec 19')).toBeTruthy()
    expect(within(hover).getByText('Lost').parentElement?.nextSibling?.textContent).toBe('300')
    expect(within(hover).getByText('of the week before').parentElement?.nextSibling?.textContent).toBe('20%')
    expect(within(hover).queryByText(/Still counting/)).toBeNull()
  })

  it('says of the week that is not over until when it counts', () => {
    const hover = hoverOver(3)
    expect(within(hover).getByText('Lost').parentElement?.nextSibling?.textContent).toBe('known when it ends')
    expect(textOf(within(hover).getByText(/Still counting/))).toBe('Still counting until Dec 26')
  })

  it('has a dot beside the four groups, and none beside what follows from them', () => {
    const dots = [...hoverOver(2).querySelectorAll<HTMLElement>('.rounded-full')].map(dot => dot.style.backgroundColor)
    expect(dots.map(Boolean)).toEqual([true, true, true, false, true, false, false])
  })
})

describe('the first weeks of a project', () => {
  const since = (day: string) => ({ ...WEEKS, historyStartTime: timestampFromDate(new Date(`${day}T09:30:00Z`)) })

  it('come with a line that says why so many look new', () => {
    draw(since('2026-12-02'))
    expect(
      screen.getByText('Pug has events since Dec 2. Whoever came before that looks new in the first weeks.'),
    ).toBeTruthy()
  })

  it('say it of the event where one is counted', () => {
    draw(since('2026-12-02'), { name: 'purchase', ofAnyEvent: false })
    expect(
      screen.getByText('Pug has this event since Dec 2. Whoever did it before that looks new in the first weeks.'),
    ).toBeTruthy()
  })

  it('are over once the chart starts later', () => {
    draw()
    expect(screen.queryByText(/looks new/)).toBeNull()
  })
})

it('is a table to a screen reader', () => {
  const tuesday = periodFrom('2026-12-22T00:00:00Z', [5, 1, 1200, 4])
  const today = periodFrom('2026-12-23T00:00:00Z', [2, 0, 7])
  draw(answerWith(DAY, [tuesday, today]))
  const rows = within(screen.getByRole('table')).getAllByRole('row')
  expect(rows.map(row => [...row.children].map(({ textContent }) => textContent))).toEqual([
    ['Day', 'New', 'Back after a break', 'Stayed', 'Lost'],
    ['Tue, Dec 22', '5', '1', '1,200', '4'],
    ['Wed, Dec 23', '2', '0', '7', 'known when it ends'],
  ])
})
