import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { daysFrom, overTimeFrom, repeat } from '@/test/funnel-points'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'
import type { Counted } from '../still-counting'
import { FunnelOverTime } from './funnel-over-time'

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const { DAY } = Granularity
const NOW = new Date('2026-12-31T15:20:00Z')
const upToNow = (from: Date): Counted => ({ range: { from, to: NOW, label: 'Last 30 days' }, at: NOW })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

type Props = ComponentProps<typeof FunnelOverTime>

// Static skips the reveal, which wipes the lines in.
const chart = (overTime: Props['overTime'], props: Partial<Props> = {}) => (
  <StaticChartPreviewProvider>
    <FunnelOverTime overTime={overTime} granularity={DAY} timeZone="UTC" {...props} />
  </StaticChartPreviewProvider>
)
const text = (container: HTMLElement) => container.textContent?.replaceAll('\u00a0', ' ') ?? ''
const linesIn = (container: HTMLElement) => container.querySelectorAll('svg path[stroke^="url("][stroke*="solid"]')

const plotOf = (container: HTMLElement) =>
  container.querySelector('svg > g[transform^="translate("]') as unknown as HTMLElement

// With no layout, clientX is the x on the plot, which the labels beside it leave some 700px of.
const rowsAt = async (container: HTMLElement, bucket: number, of: number) => {
  fireEvent.mouseMove(plotOf(container), { clientX: (700 * bucket) / (of - 1), clientY: 100 })
  await act(() => new Promise(resolve => setTimeout(resolve, 300)))
  return [...document.querySelectorAll('.text-chart-tooltip-muted')].map(label =>
    [label.textContent, label.parentElement?.nextElementSibling?.textContent].filter(Boolean).join(': '),
  )
}

// Three days that had their week, and one that still has time.
const FEW_DAYS = daysFrom('2026-12-21', 4)
const FEW: Counted = { range: { from: FEW_DAYS[0], to: new Date('2026-12-24T23:59:59.999Z') }, at: NOW }
// Of 5,000 starts, 3,000 people, and 936 of those finished.
const steady = (kinds?: string[]) =>
  overTimeFrom('1000/300 2000/400 1000/250 1000/100+', FEW_DAYS, { counted: FEW, kinds, once: '3000/936' })

describe('a funnel over time', () => {
  it('says what its final days come to, and between what they are', () => {
    const { container } = render(chart(steady()))
    expect(screen.getByText('app_open → purchase within 7 days')).toBeTruthy()
    // 950 of the 4,000 people, so the day with twice as many weighs twice as much.
    expect(text(container)).toContain('23.8%on an average day')
    expect(text(container)).toContain('highest30.0% · lowest20.0% · each person once31.2%')
  })

  it('draws the end in dots that can still rise', () => {
    const { container } = render(chart(steady()))
    expect(linesIn(container)).toHaveLength(1)
    expect(container.querySelectorAll('path[stroke*="dots"]')).toHaveLength(1)
    expect(container.querySelector('[data-open-end]')).not.toBeNull()
  })

  it('has its words below the line, though that falls to nothing further on', () => {
    const days = `${repeat(8, '1000/300')} ${[290, 280, 260, 230, 180, 110, 0].map(made => `1000/${made}+`).join(' ')}`
    const { container } = render(chart(overTimeFrom(days, daysFrom('2026-12-17', 15))))
    const [strip, words] = ['rect', 'text'].map(name => container.querySelector(`[data-open-end] ${name}`))
    expect(words?.textContent).toBe('Still counting')
    expect(Number(strip?.getAttribute('height')) - Number(words?.getAttribute('y'))).toBe(9)
  })

  it('says of a day what its rate is made of, and until when it counts', async () => {
    const { container } = render(chart(steady()))
    expect(await rowsAt(container, 0, 4)).toEqual(['Conversion: 30.0%', 'app_open: 1,000', 'purchase: 300'])
    expect(await rowsAt(container, 3, 4)).toEqual([
      'Conversion: 10.0%',
      'app_open: 1,000',
      'purchase: 100',
      'Still counting until midnight',
    ])
  })

  it('tells both ends apart where they are the same event', async () => {
    const { container } = render(chart(steady(['page_view', 'signup', 'page_view'])))
    expect(screen.getByText('page_view → page_view within 7 days')).toBeTruthy()
    expect(await rowsAt(container, 0, 4)).toEqual(['Conversion: 30.0%', 'page_view: 1,000', 'page_view (2): 300'])
  })

  it('has no rate for a day with fewer than ten people', async () => {
    const { container } = render(chart(overTimeFrom('1000/300 9/3 1000/250 1000/200', FEW_DAYS)))
    expect(await rowsAt(container, 1, 4)).toEqual(['Conversion: too few people', 'app_open: 9', 'purchase: 3'])
  })

  it('says why there is no line where no day has ten', () => {
    const { container } = render(chart(overTimeFrom('9/3 8/2 7/1', daysFrom('2026-12-01', 3))))
    expect(container.querySelector('svg path')).toBeNull()
    // All of them together still have a rate.
    expect(text(container)).toContain('25.0%on an average day')
    expect(screen.getByText('Too few people a day for a line: a point needs 10')).toBeTruthy()
  })
})

describe('a funnel over time with few people', () => {
  const quiet = () => overTimeFrom('60/18 50/15 60/18 40/8', FEW_DAYS, { once: '160/40' })

  it('shows where the rate likely is', async () => {
    const captions = vi.fn((_: { hasBand: boolean }) => <p>caption</p>)
    const { container } = render(chart(quiet(), { captions }))
    expect(container.querySelector('g.chart-band')).not.toBeNull()
    expect(captions).toHaveBeenLastCalledWith({ hasBand: true, comparison: undefined })
    expect((await rowsAt(container, 0, 4)).slice(0, 2)).toEqual(['Conversion: 30.0%', 'Likely: 19.9% to 42.5%'])
  })

  // The range holds for a share of people. The tries of one person are too much alike for it.
  it('says nothing of that where a person counts more than once', () => {
    const captions = vi.fn((_: { hasBand: boolean }) => null)
    const { container } = render(chart(quiet(), { captions, oncePer: 'order_id' }))
    expect(container.querySelector('g.chart-band')).toBeNull()
    expect(captions).toHaveBeenLastCalledWith({ hasBand: false, comparison: undefined })
    expect(text(container)).toContain('each order_id once25.0%')
    // A page translator leaves the project's own name for it alone.
    expect(screen.getByText('order_id').getAttribute('translate')).toBe('no')
  })

  it('doesn’t say people either where a person counts more than once', () => {
    render(chart(overTimeFrom('9/3 8/2 7/1', daysFrom('2026-12-01', 3)), { oncePer: 'order_id' }))
    expect(screen.getByText('Too few a day for a line: a point needs 10')).toBeTruthy()
  })
})

describe('a funnel over time while no day is final', () => {
  const days = daysFrom('2026-12-28', 4)
  const open = () => overTimeFrom(repeat(4, '500/50+'), days, { counted: upToNow(days[0]) })

  it('says so in place of the figures, and draws all of it in dots', () => {
    const { container } = render(chart(open()))
    expect(screen.getByText('No day has had its 7 days yet')).toBeTruthy()
    expect(
      screen.getByText('The first one is final on Jan 5, 2027. Until then the whole line can still rise.'),
    ).toBeTruthy()
    expect(text(container)).not.toContain('on an average day')
    expect(container.querySelectorAll('path[stroke*="dots"]')).toHaveLength(1)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers what would make one final, where that can be changed', () => {
    const help = { onLimit: vi.fn(), onRange: vi.fn() }
    render(chart(open(), { help }))
    fireEvent.click(screen.getByRole('button', { name: 'Give everyone 1 day' }))
    expect(help.onLimit).toHaveBeenCalledWith(86_400)
    fireEvent.click(screen.getByRole('button', { name: 'Show the last 30 days' }))
    expect(help.onRange.mock.calls[0][0].label).toBe('Last 30 days')
  })

  it('stops saying when the first will be once that is over', () => {
    const answer = open()
    vi.setSystemTime(new Date('2027-01-05T00:00:01Z'))
    render(chart(answer))
    expect(screen.getByText('No day has had its 7 days yet')).toBeTruthy()
    expect(screen.queryByText(/The first one is final/)).toBeNull()
  })
})

describe('a funnel over time beside an earlier period', () => {
  const twoWeeks = (rate: (i: number) => number) => [...Array(14).keys()].map(i => `1000/${rate(i)}`).join(' ')
  const now = () =>
    overTimeFrom(
      twoWeeks(i => 270 + (i % 7)),
      daysFrom('2026-12-08', 14),
    )
  const before = (rate: number) =>
    overTimeFrom(
      twoWeeks(i => rate + (i % 7)),
      daysFrom('2026-11-24', 14),
    )
  const drawn = (answer: Props['before'], captions: Props['captions'] = () => null) =>
    render(chart(now(), { comparedTo: 'vs prior 14 days', before: answer, captions }))

  it('says what it was, and what that is worth, in place of each person once', async () => {
    const captions = vi.fn(() => null)
    const { container } = drawn(before(227), captions)
    expect(text(container)).toContain('27.3%on an average day')
    expect(text(container)).toContain('up from 23.0%, likely real')
    expect(text(container)).not.toContain('each person once')
    expect(captions).toHaveBeenLastCalledWith({ hasBand: false, comparison: 'line' })
    expect((await rowsAt(container, 0, 14)).slice(0, 2)).toEqual(['Conversion: 27.0%', 'vs prior 14 days: 22.7%'])
  })

  it('says down where it fell, and neither where both read the same', () => {
    const { container, unmount } = drawn(before(300))
    expect(text(container)).toContain('down from 30.3%, likely real')
    unmount()
    expect(text(drawn(before(270)).container)).toContain('before 27.3%')
  })

  // A March that went badly at its end, beside all that a February has.
  it('says what its headline rose or fell from, where the earlier period has fewer days', () => {
    const march = overTimeFrom(`${repeat(28, '100/95')} ${repeat(3, '100/0')}`, daysFrom('2026-03-01', 31))
    const february = overTimeFrom(repeat(28, '100/90'), daysFrom('2026-02-01', 28))
    const { container } = render(chart(march, { comparedTo: 'vs prior month', before: february }))
    expect(text(container)).toContain('85.8%on an average day')
    expect(text(container)).toContain('down from 90.0%, could be chance')
  })

  it('has the change’s room before its value is known', () => {
    const { container } = drawn(undefined)
    expect(container.querySelector('.inline-grid')?.children).toHaveLength(1)
    expect(text(container)).not.toContain('each person once')
  })

  // One final day has no highest, no lowest, and one point beside it.
  it('has nothing but the change where a single day is final', () => {
    const captions = vi.fn(() => null)
    const two = (days: string, first: string) => overTimeFrom(days, daysFrom(first, 2))
    const before = two('1000/230 1000/230', '2026-12-21')
    const props = { comparedTo: 'vs prior 2 days', before, captions }
    const { container } = render(chart(two('1000/300 1000/100+', '2026-12-23'), props))
    expect(text(container)).toContain('up from 23.0%')
    expect(container.querySelector('.inline-grid')?.previousElementSibling).toBeNull()
    expect(captions).toHaveBeenLastCalledWith({ hasBand: false, comparison: undefined })
  })

  // A young shop had its first few buyers then, so there is a number to go by, and no line.
  it.each([
    ['too few started on every day', `${repeat(13, '9/2')} 7/4`, 'up from 24.2%'],
    ['enough started on every other day alone', repeat(7, '10/3 9/2'), 'up from 26.3%'],
    ['nobody started', repeat(14, '-'), undefined],
  ])('says why it has no line where %s', (_, days, change) => {
    const captions = vi.fn(() => null)
    const starts = daysFrom('2026-11-24', 14)
    const few = overTimeFrom(days, starts, {
      counted: { range: { from: starts[0], to: daysFrom('2026-12-08', 1)[0] }, at: NOW },
    })
    const { container } = drawn(few, captions)
    expect(captions).toHaveBeenLastCalledWith({ hasBand: false, comparison: 'few' })
    // Single days are in the hover box, and have no line between them.
    const dashed = [...container.querySelectorAll('path[stroke-dasharray]')].map(path => path.getAttribute('d'))
    expect(dashed.filter(d => /[LC]/.test(d ?? ''))).toEqual([])
    if (change) expect(text(container)).toContain(change)
    else expect(container.querySelector('.inline-grid')?.children).toHaveLength(1)
  })
})

describe('the trend of a funnel over time', () => {
  const days = daysFrom('2026-10-01', 84)
  const weeks = (rate: (i: number) => number) => [...days.keys()].map(i => `1000/${Math.round(rate(i))}`).join(' ')

  it('is said and drawn when it is on', () => {
    const rising = overTimeFrom(
      weeks(i => 200 + i),
      days,
    )
    const { container, rerender } = render(chart(rising, { showsTrend: true }))
    expect(text(container)).toContain('trend+3% a week')
    rerender(chart(rising))
    expect(text(container)).not.toContain('trend')
  })

  it('is said to be missing where there is none', () => {
    const { container } = render(
      chart(
        overTimeFrom(
          weeks(i => 250 + (i % 14 < 7 ? 20 : -20)),
          days,
        ),
        { showsTrend: true },
      ),
    )
    expect(text(container)).toContain('no clear trend')
  })
})

describe('the parts of a funnel over time', () => {
  const parts = () =>
    overTimeFrom(
      {
        IN: '2000/500 2000/500 2000/400+',
        DE: '1500/300 1500/300 1500/200+',
        PT: '61/20 59/19 60/9+',
        FI: '3/1 4/1 5/1+',
        // Nobody started there on a day that is final.
        US: '- - 800/90+',
      },
      daysFrom('2026-12-22', 3),
    )
  const row = (name: string) =>
    screen.getByRole('checkbox', { name: new RegExp(`^${name}`) }).closest('tr') as HTMLElement
  const cells = (name: string) =>
    within(row(name))
      .getAllByRole('cell')
      .map(cell => cell.textContent)
  const isTicked = (name: string) => within(row(name)).getByRole('checkbox').getAttribute('aria-checked') === 'true'

  it('are listed with what their final days come to', () => {
    render(chart(parts()))
    expect(screen.getByText('Dec 22 – Dec 23, the days that are final')).toBeTruthy()
    const heads = screen.getAllByRole('columnheader').map(head => head.textContent)
    expect(heads).toEqual(['Started', 'Completed', 'Conversion'])
    expect(cells('India')).toEqual(['4,000', '1,000', '25.0%'])
    expect(cells('Germany')).toEqual(['3,000', '600', '20.0%'])
    expect(cells('United States')).toEqual(['0', '0', '–'])
  })

  it('have the words of the next answer on a page that a browser has translated', () => {
    const kinds = ['app_open', 'cart', 'purchase']
    const answer = (first: string, splitStep: number) =>
      chart(overTimeFrom({ IN: '900/90 900/90' }, daysFrom(first, 2), { kinds, splitStep }))
    const { rerender } = render(answer('2026-12-01', 2))
    const [head] = screen.getAllByRole('columnheader')
    expect(head.textContent).toBe('Got there')
    translatePage(head)
    translatePage(screen.getByText('Dec 1 – Dec 2, the days that are final'))
    rerender(answer('2026-12-08', 1))
    expect(head.textContent).toBe('Started')
    expect(screen.getByText('Dec 8 – Dec 9, the days that are final')).toBeTruthy()
  })

  it('say where they start, where a later step splits the funnel', () => {
    const FROM_CART = 'Each line counts only those who got to cart, by when they started.'
    const heads = () => screen.getAllByRole('columnheader').map(head => head.textContent)
    const days = daysFrom('2026-12-01', 2)
    const split = (splitStep: number) =>
      chart(overTimeFrom({ IN: '900/90 900/90' }, days, { kinds: ['app_open', 'cart', 'purchase'], splitStep }))
    const { rerender } = render(split(2))
    expect(screen.getByText(sentence(FROM_CART))).toBeTruthy()
    expect(heads()).toEqual(['Got there', 'Completed', 'Conversion'])
    rerender(split(1))
    expect(screen.queryByText(sentence(FROM_CART))).toBeNull()
    expect(heads()).toEqual(['Started', 'Completed', 'Conversion'])
  })

  it('start with those that have enough people, and say why the others don’t', () => {
    const { container } = render(chart(parts()))
    const names = ['India', 'Germany', 'Portugal', 'Finland', 'United States']
    expect(names.filter(isTicked)).toEqual(['India', 'Germany'])
    expect(linesIn(container)).toHaveLength(2)
    expect(row('Portugal').textContent).toContain('about 60 people a day, so its line jumps')
    expect(row('Finland').textContent).toContain('too few people for a line')
    expect(row('United States').textContent).toContain('too few people for a line')
    expect(row('India').textContent).not.toContain('people')
  })

  it('are drawn or not by a click on the row or a key on its box', () => {
    const { container } = render(chart(parts()))
    fireEvent.click(row('Germany'))
    expect(isTicked('Germany')).toBe(false)
    expect(linesIn(container)).toHaveLength(1)
    // A key on a button is a click on it.
    fireEvent.click(within(row('Portugal')).getByRole('checkbox'))
    expect(isTicked('Portugal')).toBe(true)
    expect(linesIn(container)).toHaveLength(2)
  })

  // As when the breakdown or a filter changes while the chart stays up.
  it('are drawn as if nobody had ticked any, where they are others than before', () => {
    const { rerender } = render(chart(parts()))
    fireEvent.click(row('Germany'))
    fireEvent.click(row('Portugal'))
    rerender(chart(overTimeFrom({ FR: '900/90 900/90', DE: '800/90 800/90' }, daysFrom('2026-12-22', 2))))
    expect(isTicked('France')).toBe(true)
    expect(isTicked('Germany')).toBe(false)
  })

  it('leave the chart’s room when none is drawn', () => {
    const { container } = render(chart(parts()))
    fireEvent.click(row('India'))
    fireEvent.click(row('Germany'))
    expect(container.querySelector('svg path')).toBeNull()
    expect(container.querySelector('.h-70')).not.toBeNull()
  })

  it('say of a day how many of how many', async () => {
    const { container } = render(chart(parts()))
    fireEvent.click(row('Finland'))
    expect(await rowsAt(container, 0, 3)).toEqual([
      'India: 25.0% of 2,000',
      'Germany: 20.0% of 1,500',
      'Finland: too few people',
    ])
  })

  // As a person's tries can be in several parts, there is no telling whether they differ.
  it('have no word for how sure a difference is, and no band', () => {
    const { container } = render(chart(parts()))
    expect(text(container)).not.toMatch(/likely real|could be chance/)
    expect(container.querySelector('g.chart-band')).toBeNull()
  })

  it('are only a legend while no day is final', () => {
    const two = { IN: '900/90+ 900/90+', DE: '800/90+ -' }
    const { container } = render(chart(overTimeFrom(two, daysFrom('2026-12-30', 2))))
    expect(screen.getByText('No day has had its 7 days yet')).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.queryByRole('columnheader')).toBeNull()
    expect(screen.queryByRole('cell')).toBeNull()
    expect(container.querySelectorAll('path[stroke*="dots"]').length).toBeGreaterThan(0)
  })

  it('are a list even where there is only one', () => {
    render(chart(overTimeFrom({ IN: '2000/500 2000/500' }, daysFrom('2026-12-22', 2))))
    expect(cells('India')).toEqual(['4,000', '1,000', '25.0%'])
  })
})

describe('a funnel over time on a dashboard', () => {
  it('has the time people had among its figures, and no name, as the tile’s head has one', () => {
    const { container } = render(chart(steady(), { compact: true }))
    expect(text(container)).toContain('23.8%on an average day')
    expect(text(container)).toContain('within 7 days · highest30.0% · lowest20.0%')
    expect(screen.queryByText('app_open → purchase within 7 days')).toBeNull()
  })
})
