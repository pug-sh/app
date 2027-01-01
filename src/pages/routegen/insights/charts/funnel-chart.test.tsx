import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { compiledThemeAtom, installedThemesAtom, themeModeAtom, themeSelectionAtom } from '@/data/theme.atoms'
import { getSeriesColor, setSeriesPalette } from '@/lib/event-colors'
import { i18n } from '@/lib/language'
import { translatePage } from '@/test/page-translator'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { sentence } from '@/test/sentence'
import { timed } from '@/test/step-timing'
import type { OncePer } from '../once-per'
import { FunnelBreakdownView, FunnelChart } from './funnel-chart'
import { LaterStepLine } from './later-step-line'

const EMBER = {
  id: 'installed-ember' as const,
  text: JSON.stringify({
    version: 1,
    name: 'Ember',
    variants: { dark: { data: { events: { page_view: '#ff5f5f' } } } },
  }),
  hash: 'ember',
  installedAt: 0,
  source: 'file' as const,
}

const series = [
  {
    label: 'All',
    color: '#888888',
    steps: [
      { name: 'page_view', count: 100 },
      { name: 'click', count: 40 },
    ],
  },
]

// happy-dom lays everything out at 0x0, and the vendored funnel measures itself and draws nothing
// until it has a size.
const giveSize = () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
}

// Two dark themes share a polarity, so step colours cached on anything but the theme revision stay
// on the first theme's palette.
it('re-colours its steps when switching between two dark themes', () => {
  giveSize()
  const store = createStore()
  store.set(themeModeAtom, 'dark')
  setSeriesPalette(store.get(compiledThemeAtom).data)
  const { container } = render(
    <Provider store={store}>
      <FunnelChart series={series} colorByStep />
    </Provider>,
  )
  const pugDark = store.get(compiledThemeAtom).data.events.page_view.line
  expect(container.innerHTML).toContain(pugDark)

  act(() => {
    store.set(installedThemesAtom, [EMBER])
    store.set(themeSelectionAtom, { light: 'pug', dark: EMBER.id })
    setSeriesPalette(store.get(compiledThemeAtom).data)
  })

  const ember = store.get(compiledThemeAtom).data.events.page_view.line
  expect(ember).not.toBe(pugDark)
  expect(container.innerHTML).toContain(ember)
})

it('gives the step of a saved event the colour of its row, which goes by its id', () => {
  giveSize()
  const steps = [
    { name: 'page_view', count: 100 },
    { name: 'Signed up', kind: SIGNED_UP_KIND, count: 40 },
  ]
  const { container } = render(<FunnelChart series={[{ label: 'All', color: '#888888', steps }]} />)
  expect(container.innerHTML).toContain(getSeriesColor(SIGNED_UP_KIND, 1).line)
  expect(container.innerHTML).not.toContain(getSeriesColor('Signed up', 1).line)
})

const stepsOf = (...counts: number[]) => counts.map((count, i) => ({ name: `step ${i + 1}`, count }))

it('puts the times of a step right under their heads', () => {
  giveSize()
  const steps = [
    { name: 'page_view', count: 9 },
    { name: 'click', count: 5, timing: timed([8, 9, 10, 12, 30]) },
  ]
  render(<FunnelChart series={[{ label: 'All', color: '#888888', steps }]} />)
  const [heads, cells] = screen
    .getAllByRole('row')
    .map(row => [...row.children].slice(1).map(({ className }) => className.match(/\bp[lrx]-\S+/g)))
  expect(cells).toEqual(heads)
})

// The vendored chart has its numbers on a higher layer than the page has its filter bar.
it('passes under the filter bar as the page scrolls, and only the box of a step lies over it', () => {
  giveSize()
  const { container } = render(
    <FunnelChart series={[{ label: 'All', color: '#888888', steps: stepsOf(300, 200, 100) }]} />,
  )
  const steps = [...container.querySelectorAll('.cursor-pointer.absolute')]
  expect(steps.map(step => !!step.closest('.isolate'))).toEqual([true, true, true])
  fireEvent.mouseEnter(steps[1])
  expect(screen.getByText('Completed').closest('.isolate')).toBeNull()
})

// It has no size here, so where it begins is worked out from its style, in percent of the chart's width.
it('keeps the box of a step inside the chart, even one as wide as the chart', () => {
  giveSize()
  const { container } = render(
    <FunnelChart series={[{ label: 'All', color: '#888888', steps: stepsOf(300, 200, 100) }]} />,
  )
  for (const step of container.querySelectorAll('.cursor-pointer.absolute')) {
    fireEvent.mouseEnter(step)
    const box = screen.getByText('Completed').closest<HTMLElement>('.absolute')
    expect(box?.className).toContain('max-w-[min(100%,20rem)]')
    const shift = box?.style.transform.match(/-?[\d.]+(?=%)/)?.[0]
    expect(Number.parseFloat(box?.style.left ?? '') + Number(shift)).toBeCloseTo(0)
  }
})

describe('the name of a step', () => {
  const CHECKOUT = ['checkout_started', 'checkout_completed']
  // The vendored chart has no prop for the look of its names, so ours finds them by classes that an update can change.
  const named = (
    rule: string,
    { compact, parts = ['All'], labels = [] }: { compact?: boolean; parts?: string[]; labels?: string[] } = {},
    steps = CHECKOUT,
  ) => {
    giveSize()
    const counted = steps.map((name, step) => ({ name, label: labels[step], count: step === 0 ? 9 : 4 }))
    const series = parts.map(label => ({ label, color: '#888888', steps: counted }))
    const { container } = render(<FunnelChart series={series} compact={compact} />)
    const chart = container.querySelector('.isolate')
    const [, target = 'none'] = chart?.className.match(new RegExp(`\\[&_(\\S+)]:${rule}(?!\\S)`)) ?? []
    return [...(chart?.querySelectorAll(target) ?? [])].map(name => name.textContent)
  }

  it('has two lines on the page, and breaks between its parts', () => {
    expect(named('line-clamp-2')).toEqual(['checkout_\u200bstarted', 'checkout_\u200bcompleted'])
  })

  it('is cut to one line in a tile and beside other funnels', () => {
    expect(named('truncate', { compact: true })).toEqual(CHECKOUT)
    cleanup()
    expect(named('truncate', { parts: ['Chrome', 'Firefox'] })).toEqual(CHECKOUT)
  })

  // The chart tells its steps apart by name.
  it('is no other step’s, even where a saved event is called like the second of one that comes twice', () => {
    const steps = ['Signed up', 'Signed up', 'Signed up (2)']
    expect(named('truncate', { compact: true }, steps)).toEqual(['Signed up', 'Signed up (3)', 'Signed up (2)'])
  })

  it('is the one that the whole funnel has for it, in a part that begins later', () => {
    const labels = ['checkout_started (2)']
    expect(named('truncate', { compact: true, labels })).toEqual(['checkout_started (2)', 'checkout_completed'])
  })

  // The vendored chart gives it 16% of the funnel's height, and so little is less than a line in a small tile.
  it('keeps the height of its line however low the funnel is, and so does its count', () => {
    expect(named('min-h-5', { compact: true })).toEqual(CHECKOUT)
    cleanup()
    expect(named('min-h-5', { parts: ['Chrome', 'Firefox'] })).toEqual(CHECKOUT)
    cleanup()
    expect(named('min-h-6', { parts: ['Chrome', 'Firefox'] })).toEqual(['9', '4'])
  })
})

describe('in a narrow box', () => {
  const COUNTS = [12_400, 10_168, 8_338, 6_837, 5_606, 4_597, 3_769, 3_091]
  const part = (label: string, steps: number, counts = COUNTS) => ({
    label,
    color: '#888888',
    steps: stepsOf(...counts.slice(0, steps)),
  })

  const drawn = (width: number, ...series: ReturnType<typeof part>[]) => {
    cleanup()
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(128)
    const { container } = render(<FunnelChart series={series} />)
    return [...container.querySelectorAll<HTMLElement>('.isolate')].map(chart => {
      const numbers = [...chart.querySelectorAll('.cursor-pointer.absolute span')].map(el => el.textContent)
      return {
        counts: numbers.filter(text => /^[\d.]+K?$/.test(text ?? '')).length,
        percentages: numbers.filter(text => text?.endsWith('%')),
      }
    })
  }
  const SHARES = ['100%', '82%', '67%', '55%', '45%', '37%', '30%', '25%']

  it('leaves out numbers that are wider than a step, and has them in its box', () => {
    expect(drawn(275, part('All', 4))).toEqual([{ counts: 4, percentages: SHARES.slice(0, 4) }])
    expect(drawn(340, part('All', 8))).toEqual([{ counts: 0, percentages: SHARES }])
    // 100% says the least, so it goes first, wherever it stands.
    expect(drawn(300, part('All', 8))).toEqual([{ counts: 0, percentages: SHARES.slice(1) }])
    const nobodyLeftAtFirst = [COUNTS[0], ...COUNTS]
    expect(drawn(300, part('All', 8, nobodyLeftAtFirst))).toEqual([{ counts: 0, percentages: SHARES.slice(1, 7) }])
    expect(drawn(200, part('All', 8))).toEqual([{ counts: 0, percentages: [] }])

    fireEvent.mouseEnter(document.querySelectorAll('.cursor-pointer.absolute')[1])
    expect(screen.getByText('Completed').nextSibling?.textContent).toBe('10.2K')
    expect(screen.getByText('From start').nextSibling?.textContent).toBe('82.0%')
  })

  it('leaves them out of all the parts of a split, or of none', () => {
    const small = part('Japan', 8, [638, 523, 429, 352, 288, 237, 194, 159])
    expect(drawn(340, small)[0].counts).toBe(8)
    expect(drawn(340, part('India', 8), small).map(({ counts }) => counts)).toEqual([0, 0])
  })

  it('keeps each part of a split high enough for its numbers', () => {
    drawn(112, part('India', 3), part('Japan', 3))
    const charts = [...document.querySelectorAll('.isolate')]
    expect(charts.map(chart => chart.classList.contains('min-h-32'))).toEqual([true, true])
  })

  it('takes the space beside a percentage first', () => {
    const spaceAt = (width: number) => {
      drawn(width, part('All', 8))
      const chart = document.querySelector<HTMLElement>('.isolate')
      // The vendored chart has no prop for it, so ours finds the percentages by a class that an update can change.
      const [, target = 'none'] = chart?.className.match(/\[&_(\S+)]:px-\(--space\)/) ?? []
      expect(chart?.querySelectorAll(target)).toHaveLength(8)
      expect(chart?.className).toContain(`[&_${target}:empty]:hidden`)
      return Number.parseFloat(chart?.style.getPropertyValue('--space') ?? '')
    }
    expect(spaceAt(800)).toBe(12)
    expect(spaceAt(360)).toBeGreaterThan(1)
    expect(spaceAt(360)).toBeLessThan(12)
  })

  it('has two funnels beside each other only where every step has room in both', () => {
    const least = (steps: number) => {
      cleanup()
      const { container } = render(<FunnelChart series={[part('India', steps), part('Japan', steps)]} />)
      const columns = container.querySelector<HTMLElement>('.grid')?.style.gridTemplateColumns
      return Number(columns?.match(/min\(100%, ([\d.]+)px\)/)?.[1])
    }
    expect(least(2)).toBe(192)
    expect(least(4)).toBe(192)
    expect(least(8)).toBe(384)

    // 12.4K is longer in Russian.
    i18n.loadAndActivate({ locale: 'ru', messages: {} })
    onTestFinished(() => i18n.loadAndActivate({ locale: 'en', messages: {} }))
    expect(least(4)).toBeGreaterThan(192)
  })
})

it('prints the shares of a step to a tenth', () => {
  giveSize()
  const { container } = render(
    <FunnelChart series={[{ label: 'All', color: '#888888', steps: stepsOf(300, 200, 100) }]} />,
  )
  fireEvent.mouseEnter(container.querySelectorAll('.cursor-pointer.absolute')[2])
  const share = (name: string) => screen.getByText(name).nextElementSibling?.textContent
  expect([share('From start'), share('From previous')]).toEqual(['33.3%', '50.0%'])
})

// What the box of a step says under its name.
const linesOf = (at: number, counts: number[], oncePer?: OncePer) => {
  giveSize()
  const series = [{ label: 'All', color: '#888888', steps: stepsOf(...counts) }]
  const { container } = render(<FunnelChart series={series} oncePer={oncePer} />)
  fireEvent.mouseEnter(container.querySelectorAll('.cursor-pointer.absolute')[at])
  const lines = screen.getByText('Completed').parentElement?.parentElement?.children ?? []
  return [...lines].map(line => [...line.children].map(part => part.textContent).join(' ') || line.textContent)
}

it('has under each share of a step the range that likely holds the true one', () => {
  expect(linesOf(2, [300, 200, 100])).toEqual([
    'Completed 100',
    'From start 33.3%',
    'likely 28.2–38.8%',
    'From previous 50.0%',
    'likely 43.1–56.9%',
    'Drop-off 100',
  ])
})

it('has no range at the first step, which is always everybody', () => {
  expect(linesOf(0, [300, 200, 100])).toEqual(['Completed 300', 'From start 100.0%'])
})

it('has no range for a share of nobody', () => {
  expect(linesOf(2, [100, 0, 0])).toEqual([
    'Completed 0',
    'From start 0.0%',
    'likely 0.0–3.7%',
    'From previous 0.0%',
    'Drop-off 0',
  ])
})

it('prints the conversion of a split to a tenth', () => {
  const split = (label: string, last: number) => ({ label, color: '#888888', steps: stepsOf(300, last) })
  render(<FunnelBreakdownView series={[split('x', 100), split('y', 50)]} />)
  // The highest first, then each row's own.
  expect(screen.getAllByText(/^[\d.]+%$/).map(share => share.textContent)).toEqual(['33.3%', '33.3%', '16.7%'])
})

describe("a split's word", () => {
  const split = (label: string, first: number, last: number, value = label) => ({
    label,
    color: '#888888',
    steps: stepsOf(first, first - 1, last),
    breakdown: { $os: value },
  })
  const wordOf = (label: string) => {
    const row = screen.getAllByText(label).at(-1)?.closest('.group')
    return row?.textContent?.match(/likely real|could be chance/)?.[0]
  }

  it('says whether its rate is its own, held against all the others together', () => {
    render(
      <FunnelBreakdownView
        series={[
          split('Android', 420, 63),
          split('iOS', 380, 99),
          split('Windows', 300, 69),
          split('(others)', 460, 108, '$others'),
        ]}
      />,
    )
    expect(['Android', 'iOS', 'Windows', '(others)'].map(wordOf)).toEqual([
      'likely real',
      'could be chance',
      'could be chance',
      undefined,
    ])
    // The highest rate is one of them too, and here it's no better than the rest.
    const highest = screen.getByText('Highest conversion rate').parentElement
    expect(highest?.textContent).toBe('Highest conversion rateiOS26.1%could be chance')
    expect(screen.getByText('Most conversions').parentElement?.textContent).not.toContain('chance')
  })

  it('is left out where nobody got through, and for one split alone', () => {
    const { unmount } = render(<FunnelBreakdownView series={[split('Android', 420, 0), split('iOS', 380, 0)]} />)
    expect(['Android', 'iOS'].map(wordOf)).toEqual([undefined, undefined])
    unmount()
    const { container } = render(<FunnelBreakdownView series={[split('Android', 420, 63)]} />)
    expect(container.textContent).not.toMatch(/real|chance/)
  })
})

describe('a funnel that counts once per property', () => {
  const oncePer = {
    property: 'attempt_id',
    steps: [
      { events: 300, skipped: 0 },
      { events: 210, skipped: 7 },
      { events: 171, skipped: 70 },
      { events: 1000, skipped: 1 },
    ],
  }

  // Ten tries of one person are no ten people, so what holds for a share of people doesn't hold here.
  it('has no range under a share, and says how many events of the step lack the property', () => {
    expect(linesOf(1, [300, 200, 100, 90], oncePer)).toEqual([
      'Completed 200',
      'From start 66.7%',
      'From previous 66.7%',
      'Drop-off 100',
      'Without attempt_id 7 events (3%)',
    ])
  })

  it('says nothing of events that all have it', () => {
    expect(linesOf(0, [300, 200, 100, 90], oncePer)).toEqual(['Completed 300', 'From start 100.0%'])
  })

  // As the line over the chart does.
  it('rounds the share down', () => {
    expect(linesOf(2, [300, 200, 100, 90], oncePer).at(-1)).toBe('Without attempt_id 70 events (40%)')
  })

  it('has a share for the fewest too', () => {
    expect(linesOf(3, [300, 200, 100, 90], oncePer).at(-1)).toBe('Without attempt_id 1 event (<1%)')
  })

  // The server counts the events of all parts together.
  it('says nothing of a part of a split, and nothing of chance', () => {
    giveSize()
    const split = (label: string, last: number) => ({
      label,
      color: '#888888',
      steps: stepsOf(400, 300, last),
      breakdown: { $os: label },
    })
    const { container } = render(
      <FunnelBreakdownView series={[split('Android', 60), split('iOS', 99)]} oncePer={oncePer} />,
    )
    const step = () => fireEvent.mouseEnter(container.querySelectorAll('.cursor-pointer.absolute')[1])
    step()
    expect(screen.getByText('From previous')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Without|likely|chance/)

    // The other one alone.
    fireEvent.click(screen.getAllByText('Android').at(-1) as Element)
    expect(container.querySelectorAll('.cursor-pointer.absolute')).toHaveLength(3)
    step()
    expect(screen.getByText('From previous')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Without|likely|chance/)
  })
})

describe('a funnel split by its third step', () => {
  const PAID = { UPI: [180, 150], Card: [140, 84], Netbanking: [50, 28], Wallet: [30, 18] }
  const parts = Object.entries(PAID).map(([label, counts]) => ({
    label,
    color: '#888888',
    breakdown: { payment_method: label },
    firstStep: 3,
    steps: ['payment_started', 'order_paid'].map((name, i) => ({ name, label: name, count: counts[i] })),
  }))
  const never = {
    label: 'Never got to payment_started',
    color: '#888888',
    neverGotTo: 'payment_started',
    steps: [
      { name: 'product_viewed', count: 600 },
      { name: 'added_to_cart', count: 200 },
    ],
  }
  const STARTS_THERE = /got to payment_started\. Each funnel starts there\.$/
  const under = (head: string) => screen.getByText(head).parentElement?.textContent
  const rowOfNever = () => screen.queryByText(sentence('Never got to payment_started'))?.parentElement?.textContent

  it('says how many got there, and has whoever did not in a row without a rate', () => {
    giveSize()
    render(<FunnelBreakdownView series={[...parts, never]} />)
    expect(screen.getByText(sentence(STARTS_THERE)).textContent).toBe(
      '400 of 1K got to payment_started. Each funnel starts there.',
    )
    expect(rowOfNever()).toBe('Never got to payment_startedPeople600')
    expect(under('Highest conversion rate')).toBe('Highest conversion rateUPI83.3%likely real')
    expect(under('Most conversions')).toBe('Most conversionsUPI150')
    // Held against the other parts alone.
    expect(screen.getAllByText('could be chance')).toHaveLength(2)
  })

  it('has no such row where everybody got there', () => {
    giveSize()
    render(<FunnelBreakdownView series={parts} />)
    expect(screen.getByText(sentence(STARTS_THERE)).textContent).toBe(
      '400 of 400 got to payment_started. Each funnel starts there.',
    )
    expect(rowOfNever()).toBeUndefined()
  })

  it('has them alone where nobody got there', () => {
    render(<FunnelBreakdownView series={[never]} />)
    expect(screen.getByText(sentence('Nobody got to payment_started, so there are no parts to compare.'))).toBeTruthy()
    expect(rowOfNever()).toBe('Never got to payment_startedPeople600')
    expect(screen.queryByText('Highest conversion rate')).toBeNull()
  })

  it('counts them by the property where the funnel does', () => {
    giveSize()
    render(<FunnelBreakdownView series={[...parts, never]} oncePer={{ property: 'order_id', steps: [] }} />)
    expect(rowOfNever()).toBe('Never got to payment_startedorder_id600')
  })

  it.each([
    ['how many got there', parts, '400 of 400 got to payment_started. Each funnel starts there.'],
    ['that nobody did', [never], 'Nobody got to payment_started, so there are no parts to compare.'],
  ])('says %s after the next answer, on a page that a browser has translated', (_, next, line) => {
    const { container, rerender } = render(<LaterStepLine series={[...parts, never]} />)
    translatePage(container)
    rerender(<LaterStepLine series={next} />)
    expect(container.textContent).toBe(line)
  })

  it('says nothing of it in a split by the first step', () => {
    giveSize()
    render(<FunnelBreakdownView series={parts.map(({ firstStep: _, ...part }) => part)} />)
    expect(screen.queryByText(sentence(STARTS_THERE))).toBeNull()
  })
})
