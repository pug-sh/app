import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StepTiming } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getSeriesColor } from '@/lib/event-colors'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { timed } from '@/test/step-timing'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import type { TimingPlot } from '../funnel-timing'
import type { FunnelSeriesData } from './funnel-chart'
import { placeOfTime } from './funnel-timing-axes'
import { FunnelTimingChart } from './funnel-timing-chart'
import { axisLabelWidth } from './helpers'

const size = vi.hoisted(() => ({ width: 800, height: 160 }))
afterEach(() => {
  size.width = 800
  size.height = 160
  vi.unstubAllGlobals()
})

// happy-dom reports every element as 0x0, and an unsized chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) => children(size),
}))

// Stands in for upstream's, which opens under a real pointer only: what it would hold over the first row.
vi.mock('@/components/charts/tooltip', () => ({
  ChartTooltip: ({ content }: { content: (hover: { point: object; index: number }) => ReactNode }) => (
    <foreignObject data-testid="hover">{content({ point: {}, index: 0 })}</foreignObject>
  ),
}))

const TIMES = [8, 9, 10, 12, 30]
const DAY = 86_400

const step = (name: string, count: number, timing?: StepTiming) => ({ name, count, timing })
const funnel = (label: string, ...steps: FunnelSeriesData['steps']): FunnelSeriesData => ({
  label,
  color: '#888888',
  steps,
})
const draw = (series: FunnelSeriesData[], hasBreakdown = false, plot: TimingPlot = 'box') =>
  render(<FunnelTimingChart series={series} hasBreakdown={hasBreakdown} plot={plot} onPlotChange={vi.fn()} />).container
const drawSteps = (...steps: FunnelSeriesData['steps']) => draw([funnel('Series 1', step('visit', 300), ...steps)])
const drawSplit = (...signups: [label: string, count: number, timing?: StepTiming][]) =>
  draw(
    signups.map(([label, count, timing]) =>
      funnel(label, step('visit', 300), step('signup', count, timing), step('pay', 0)),
    ),
    true,
  )

const rows = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .map(row => [...row.children].map(({ textContent }) => textContent))
// Of the axis.
const labels = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('div[style*="bottom: 12px"]')].map(({ style, textContent }) => ({
    text: textContent ?? '',
    x: Number.parseFloat(style.left),
  }))
const NOTHING = ['–', '–', '–', '–', '–', '–']
const ESTIMATED = 'Quartiles for larger groups are estimated from samples.'

describe('the table of how long people took', () => {
  it('has a row for every step, also for one that nobody got to', () => {
    drawSteps(step('signup', 5, timed(TIMES)), step('pay', 0))
    expect(rows()).toEqual([
      [
        'Transition',
        'Timed conversions',
        'Minimum',
        '25th percentile',
        'Median',
        '75th percentile',
        '95th percentile',
        'Maximum',
      ],
      ['visit → signup', '5', '8s', '9s', '10s', '12s', '30s', '30s'],
      ['signup → pay', '0', ...NOTHING],
    ])
    expect(screen.queryByText(ESTIMATED)).toBeNull()
  })

  it('has a row for every value of a split, and no number for the rest, whose times the server never sends', () => {
    drawSplit(['Chrome', 5, timed(TIMES)], ['Safari', 0], ['(others)', 40])
    expect(rows().slice(1)).toEqual([
      ['Chrome', '5', '8s', '9s', '10s', '12s', '30s', '30s'],
      ['Safari', '0', ...NOTHING],
      ['(others)', '–', ...NOTHING],
    ])
    expect(screen.getByText('Some conversion timing data is unavailable.')).toBeTruthy()
  })

  it('names the step a split is about, which a picture of the chart would otherwise leave out', () => {
    const container = drawSplit(['Chrome', 5, timed(TIMES)])
    expect(container.querySelector('caption')?.textContent).toBe('visit → signup')
    expect(screen.getByRole('button', { name: 'transition visit → signup' }).closest('.print\\:hidden')).toBeTruthy()
  })

  it('is about the first step where an answer no longer has the one that was picked', async () => {
    const split = (...steps: FunnelSeriesData['steps']) => (
      <FunnelTimingChart
        series={[funnel('Chrome', step('visit', 300), ...steps)]}
        hasBreakdown
        plot="box"
        onPlotChange={vi.fn()}
      />
    )
    const { container, rerender } = render(split(step('signup', 5, timed(TIMES)), step('pay', 1, timed([4]))))
    fireEvent.click(screen.getByRole('button', { name: 'transition visit → signup' }))
    fireEvent.click(await screen.findByRole('button', { name: 'signup → pay' }))
    expect(container.querySelector('caption')?.textContent).toBe('signup → pay')
    rerender(split(step('signup', 5, timed(TIMES))))
    expect(container.querySelector('caption')?.textContent).toBe('visit → signup')
  })
})

it('says which numbers are estimated, and names the row, over a box', () => {
  // Of everybody's median the server knows more than the sample does.
  const container = drawSteps(step('signup', 700, timed(TIMES, 700, 11)))
  const card = screen.getByTestId('hover')
  expect(within(card).getByText('visit → signup')).toBeTruthy()
  const numbers = [...card.querySelectorAll('.justify-between')]
  expect(numbers.map(({ children: [label, value] }) => [label.textContent, value.textContent])).toEqual([
    ['Timed conversions', '700'],
    ['Minimum', '8s'],
    ['25th percentile (est.)', '9s'],
    ['Median', '11s'],
    ['75th percentile (est.)', '12s'],
    ['95th percentile', '30s'],
    ['Maximum', '30s'],
  ])
  expect(container.querySelector('caption')?.textContent).toBe('Time from previous step')
  expect(rows()[0]).toContain('25th percentile')
  expect(screen.getByText(ESTIMATED)).toBeTruthy()
})

it('says when nobody got to the step, and offers another step but no other plot', () => {
  drawSplit(['Chrome', 0], ['Safari', 0])
  expect(screen.getByRole('status').textContent).toBe('No conversions in this selection.')
  expect(screen.queryByRole('figure')).toBeNull()
  expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'transition visit → signup' })])
})

it('says the same of a funnel of one step, which has none before it', () => {
  draw([funnel('Chrome', step('visit', 300))], true)
  expect(screen.getByRole('status').textContent).toBe('No conversions in this selection.')
  expect(screen.queryByRole('button')).toBeNull()
})

it('marks all of its text, and leaves the names of events alone', async () => {
  speakTestLanguage()
  const split = drawSplit(['Chrome', 700, timed(TIMES, 700)], ['(others)', 40])
  drawSteps(step('signup', 5, timed(TIMES)), step('pay', 0))
  fireEvent.click(within(split).getAllByRole('button')[1])
  await screen.findByRole('button', { name: 'signup → pay' })
  expect(unmarkedTexts()).toEqual([])
})

describe('the axis of times', () => {
  // Most within a minute, and one after weeks: the usual case, since a funnel's window is the whole date range.
  const LONG_TAIL = [2, 5, 8, 10, 20, 60, 40 * DAY]
  const medians = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-bar-tick="median"] line')].map(line => Number(line.getAttribute('x1')))

  it.each([320, 800, 1600])('has round ones, with room between them, in %i px', width => {
    size.width = width
    vi.stubGlobal('innerWidth', width)
    const [first, ...rest] = labels(drawSteps(step('signup', 7, timed(LONG_TAIL))))
    expect(first.text).toBe('0s')
    expect(rest.length).toBeGreaterThan(0)
    let last = first
    for (const label of rest) {
      expect(label.text).toMatch(/^[\d,]+(ms|s|m|h|d)$/)
      expect(label.x - last.x).toBeGreaterThanOrEqual((axisLabelWidth(label.text) + axisLabelWidth(last.text)) / 2 + 8)
      last = label
    }
    expect(last.x).toBeLessThanOrEqual(width - 24)
  })

  it('keeps short times apart beside a very long one', () => {
    const container = drawSteps(step('signup', 7, timed(LONG_TAIL)), step('pay', 3, timed([100, 120, 140])))
    const [signup, pay] = medians(container)
    expect(signup).toBeGreaterThan(40)
    expect(pay - signup).toBeGreaterThan(40)
  })

  it('stands where the boxes do', () => {
    const container = drawSteps(step('signup', 3, timed([1, 60, 300])))
    // The labels are placed in the whole chart, and the boxes in its plot.
    const [start] = labels(container)
    const plot = container.querySelector('figure svg g[transform^="translate"]')?.getAttribute('transform')
    expect(plot).toMatch(new RegExp(`^translate\\(${start.x}\\D`))
    expect(labels(container).find(({ text }) => text === '1m')?.x).toBeCloseTo(start.x + medians(container)[0])
  })

  it('has only 0s where nobody took any time', () => {
    expect(labels(drawSteps(step('signup', 2, timed([0, 0])))).map(({ text }) => text)).toEqual(['0s'])
  })
})

describe('the names beside the boxes', () => {
  // happy-dom measures no text, so a letter counts as 8px here and an arrow as 16px.
  const names = (...steps: string[]) => {
    const drawNames = () => drawSteps(...steps.map(name => step(name, 5, timed(TIMES))))
    // As high as the chart asks to be.
    size.height = Number.parseFloat(drawNames().querySelector<HTMLElement>('figure > div')?.style.height ?? '')
    cleanup()
    return [...drawNames().querySelectorAll<HTMLElement>('span[translate="no"][style*="top"]')].map(
      ({ children, style }) => ({
        lines: [...children].map(({ textContent }) => textContent),
        middle: Number.parseFloat(style.top),
      }),
    )
  }
  const lines = (...steps: string[]) => names(...steps).map(({ lines }) => lines)
  const boxHeight = () => {
    const [median] = document.querySelectorAll('[data-bar-tick="median"] line')
    return Number(median.getAttribute('y2')) - Number(median.getAttribute('y1'))
  }

  it('have a line each, and break between their words where that is too long', () => {
    expect(lines('checkout', 'payment_completed')).toEqual([['visit → checkout'], ['checkout →', 'payment_completed']])
  })

  it('have less room on a phone', () => {
    vi.stubGlobal('innerWidth', 320)
    expect(lines('sign_up_done', '/help/contact', 'done')).toEqual([
      ['visit →', 'sign_up_done'],
      ['sign_up_done →', '/help/contact'],
      ['/help/', 'contact → done'],
    ])
  })

  it('break anywhere in a word longer than a line, and are cut after three lines', () => {
    vi.stubGlobal('innerWidth', 320)
    const word = 'abcdefghijk'
    expect(lines(word.repeat(2))).toEqual([['visit →', 'abcdefghijkabc', 'defghijk']])
    expect(lines(word.repeat(3))).toEqual([['visit →', 'abcdefghijkabc', 'defghijkabcd…']])
  })

  it('keep a flag whole, at the end of a line and where they are cut', () => {
    vi.stubGlobal('innerWidth', 320)
    const flag = '\u{1F1EB}\u{1F1F7}'
    expect(lines(`abcdefghijkl${flag}`)).toEqual([['visit →', 'abcdefghijkl', flag]])
    expect(lines(`abcdefghijkabcdefghijka${flag}bc`)).toEqual([['visit →', 'abcdefghijkabc', 'defghijka…']])
  })

  it('stay apart from the next where they take more lines, beside boxes as high as ever', () => {
    const [first, second] = names('checkout', 'pay')
    const height = boxHeight()
    cleanup()
    vi.stubGlobal('innerWidth', 320)
    const [tall, next] = names('sign_up_done', '/help/contact')
    expect(second.middle - first.middle).toBeGreaterThanOrEqual(16 + 12)
    expect(next.middle - tall.middle).toBeGreaterThanOrEqual(2 * 16 + 12)
    expect(boxHeight()).toBeCloseTo(height)
  })

  it('may break after an underscore in the table too', () => {
    const container = drawSteps(step('sign_up', 5, timed(TIMES)))
    expect(container.querySelector('tbody th')?.innerHTML).toContain('sign_<wbr>up')
  })
})

it('draws the times of a saved event in the colour of its row, which goes by its id', () => {
  const { innerHTML } = drawSteps({ ...step('Signed up', 5, timed(TIMES)), kind: SIGNED_UP_KIND })
  expect(innerHTML).toContain(getSeriesColor(SIGNED_UP_KIND, 1).line)
  expect(innerHTML).not.toContain(getSeriesColor('Signed up', 1).line)
})

describe('the violin', () => {
  // 10 s, 20 s and so on to 5 minutes.
  const EVEN = Array.from({ length: 30 }, (_, i) => 10 * (i + 1))
  const drawViolin = (...steps: FunnelSeriesData['steps']) =>
    draw([funnel('Series 1', step('visit', 900), ...steps)], false, 'violin')

  it('has a row for every step, with the numbers that it draws nowhere', () => {
    drawViolin(step('signup', 700, timed(EVEN, 700, 140)), step('pay', 0))
    expect(rows()).toEqual([
      ['Transition', 'Timed conversions', 'Median', '95th percentile'],
      ['visit → signup', '700', '2m 20s', '4m 50s'],
      ['signup → pay', '0', '–', '–'],
    ])
    expect(screen.getByText('Shapes for larger groups are estimated from samples.')).toBeTruthy()
  })

  // Its upper edge runs from the shortest time to the longest, and its lower one back.
  const outline = (container: HTMLElement) => {
    const path = container.querySelector('[data-violin] path')?.getAttribute('d') ?? ''
    const edges = [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }))
    const lower = edges.toReversed()
    const upper = edges.slice(0, edges.length / 2)
    const thickest = Math.max(...upper.map(({ y }, i) => y - lower[i].y))
    return upper.map(({ x, y }, i) => ({ x, thickness: (y - lower[i].y) / thickest }))
  }
  const placeOf = (container: HTMLElement, time: string) => {
    const [start, ...times] = labels(container)
    const label = times.find(({ text }) => text === time)
    if (!label) throw new Error(`The axis has no ${time}`)
    return label.x - start.x
  }

  it('is no longer than the times, and marks the median of everybody', () => {
    const container = drawViolin(step('signup', 700, timed(EVEN, 700, 120)))
    const points = outline(container)
    expect(points[0].x).toBeCloseTo(placeOf(container, '10s'), 0)
    expect(points.at(-1)?.x).toBeCloseTo(placeOf(container, '5m'), 0)
    const median = container.querySelector('[data-violin] circle')?.getAttribute('cx')
    expect(Number(median)).toBeCloseTo(placeOf(container, '2m'), 0)
  })

  it('shows nobody between people who were quick and others who took days', () => {
    const quick = Array.from({ length: 40 }, (_, i) => 180 + 7 * i) // 3 to 8 minutes
    const slow = Array.from({ length: 40 }, (_, i) => (2 + 0.45 * i) * DAY) // 2 to 20 days
    const container = drawViolin(step('signup', 80, timed([...quick, ...slow])))
    const thickest = (from: string, to: string) => {
      const [start, end] = [placeOf(container, from), placeOf(container, to)]
      const between = outline(container).filter(({ x }) => x >= start && x <= end)
      return Math.max(...between.map(({ thickness }) => thickness))
    }
    expect(thickest('30s', '30m')).toBe(1)
    expect(thickest('30m', '3h')).toBeLessThan(0.05)
    expect(thickest('1d', '90d')).toBeGreaterThan(0.5)
  })

  // Nearly everybody took 10 minutes, one took no time and one a day.
  const drawTogether = () =>
    drawViolin(step('signup', 128, timed([0, ...Array.from({ length: 126 }, (_, i) => 600 + i / 1000), DAY])))

  it('is thickest where nearly everybody is, beside one who took no time and one who took a day', () => {
    const container = drawTogether()
    const thickest = outline(container).find(({ thickness }) => thickness === 1)
    const median = container.querySelector('[data-violin] circle')?.getAttribute('cx')
    expect(Math.abs(Number(thickest?.x) - Number(median))).toBeLessThan(2)
  })

  it('shows next to nobody two minutes away from people who all took as long', () => {
    const points = outline(drawTogether())
    const aDay = points.at(-1)?.x ?? 0
    const at = (minutes: number) => (aDay * placeOfTime(minutes * 60)) / placeOfTime(DAY)
    const away = points.filter(({ x }) => x < at(8) || x > at(12))
    expect(Math.max(...away.map(({ thickness }) => thickness))).toBeLessThan(0.05)
  })

  it.each([
    ['spread out', EVEN],
    ['close together', EVEN.map(time => 300 + time / 10)],
  ])('has one hump for people whose times are %s', (_, times) => {
    const thickness = outline(drawViolin(step('signup', 30, timed(times)))).map(({ thickness }) => thickness)
    const top = thickness.indexOf(1)
    expect(thickness.slice(0, top)).toEqual(thickness.slice(0, top).toSorted((a, b) => a - b))
    expect(thickness.slice(top)).toEqual(thickness.slice(top).toSorted((a, b) => b - a))
    expect(thickness[0]).toBeLessThan(0.7)
  })

  it('keeps the rows where the box plot has them', () => {
    const steps = ['payment_completed', 'pay'].map(name => step(name, 5, timed(TIMES)))
    const places = (plot: TimingPlot) => {
      const container = draw([funnel('Series 1', step('visit', 900), ...steps)], false, plot)
      const names = [...container.querySelectorAll<HTMLElement>('span[translate="no"][style*="top"]')]
      return [
        container.querySelector<HTMLElement>('figure > div')?.style.height,
        ...names.map(({ innerHTML, style }) => `${style.top} ${innerHTML}`),
      ]
    }
    expect(places('violin')).toHaveLength(3)
    expect(places('violin')).toEqual(places('box'))
  })

  it('draws the times of a few people as dots', () => {
    const container = drawViolin(step('signup', 5, timed(TIMES)))
    expect(container.querySelectorAll('[data-violin] circle')).toHaveLength(TIMES.length)
    expect(container.querySelector('[data-violin] path')).toBeNull()
  })

  it('has only 0s under it where nobody took any time', () => {
    const container = drawViolin(step('signup', 30, timed(Array.from({ length: 30 }, () => 0))))
    expect(labels(container).map(({ text }) => text)).toEqual(['0s'])
  })
})
