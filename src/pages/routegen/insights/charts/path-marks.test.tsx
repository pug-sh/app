import { create } from '@bufbuild/protobuf'
import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { UserFlowQuerySchema, UserFlowResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getSeriesColor } from '@/lib/event-colors'
import { LANGUAGES, type Language } from '@/lib/languages'
import { drawnWidth, giveCanvas } from '@/test/give-canvas'
import { fadedSides, inBox, inScroller } from '@/test/lay-out'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, labelOf, VISITS } from '@/test/path-answers'
import { speak } from '@/test/speak'
import { buildSankeyData } from '../user-flow'
import { SankeyChart } from './sankey-chart'

type Answer = Pick<typeof AFTER, 'query' | 'result'>

const chartOf = ({ query, result }: Answer) => {
  const { container } = render(<SankeyChart data={buildSankeyData(result, query)} />)
  const all = (selector: string) => [...container.querySelectorAll<SVGElement>(selector)]
  const words = (selector: string) => all(selector).map(({ textContent }) => textContent)
  const labels = () => all('[data-node]').map(labelOf)
  // The first with this name, or the one in a column further on.
  const node = (name: string, skip = 0) => all('[data-node]').filter(node => labelOf(node).startsWith(name))[skip]
  const pointAt = (element: Element) => {
    fireEvent.mouseMove(element, { clientX: 40, clientY: 40 })
    return container.querySelector('[data-slot="tooltip-panel"]')?.textContent
  }
  return { container, all, words, labels, node, pointAt }
}

const at = (element: Element | null | undefined, side: string) => Number(element?.getAttribute(side))

// The hollow bar of a pause is drawn half a pixel further in.
const columnsOf = (bars: Element[]) =>
  bars
    .map(bar => at(bar, 'x'))
    .sort((a, b) => a - b)
    .filter((x, i, all) => i === 0 || x - all[i - 1] > 1)

// As the browser's font size setting does it.
const setType = (size: string) => {
  onTestFinished(() => void document.documentElement.style.removeProperty('font-size'))
  document.documentElement.style.fontSize = size
}

// With room for every name.
beforeEach(() => {
  giveCanvas()
  inBox(1000)
})

describe('the chart of a flow of people', () => {
  it.each([
    ['after an event', AFTER, ['right after', '2 after']],
    ['before one', BEFORE, ['2 before', 'right before']],
    ['between two', GOT_THERE, ['right after', '2 after']],
    ['instead of the second', DID_NOT, ['right after', '2 after']],
  ])('says how far away each step is, and nothing over the events themselves: %s', (_, answer, headings) => {
    expect(chartOf(answer).words('[data-heading]')).toEqual(headings)
  })

  it('has the number of people under an event, and the share of them beside each step', () => {
    expect(chartOf(AFTER).labels()).toEqual(
      expect.arrayContaining([
        'price_list_opened1,000 people',
        'cart_added50%',
        'faq_opened20%',
        '(others)10%',
        'price_list_opened11%',
      ]),
    )
  })

  it('takes its shares of whom it draws, and names the lane of those who are there already', () => {
    expect(chartOf(GOT_THERE).labels()).toEqual(
      expect.arrayContaining([
        'price_list_opened360 people',
        'cart_added56%',
        'purchase6%',
        'purchase28%',
        'purchase360 people',
      ]),
    )
  })

  // Others in the colour of an event would read as one.
  it('has no colour for what is no step, and tells the three apart', () => {
    const fillOf = (answer: Answer, name: string) => {
      const bar = chartOf(answer).node(name)?.querySelector('[data-bar]')
      return `${bar?.getAttribute('fill')} ${bar?.getAttribute('stroke')}`
    }
    const looks = [fillOf(AFTER, '(others)'), fillOf(GOT_THERE, 'more steps'), fillOf(DID_NOT, 'came back later')]

    expect(new Set(looks).size).toBe(3)
    expect(looks.join()).not.toMatch(/#[0-9a-f]{6}/i)
    expect(fillOf(AFTER, 'cart_added')).toContain(getSeriesColor('cart_added').line)
  })

  it('fades out where nothing follows for some, and says how many that are after the event itself', () => {
    const { node, words, all } = chartOf(AFTER)
    const picked = node('price_list_opened')
    const [end, bar] = [picked.querySelector('[data-end]'), picked.querySelector('[data-bar]')]

    expect(at(end, 'x')).toBe(at(bar, 'x') + at(bar, 'width'))
    expect(at(end, 'height')).toBeCloseTo(at(bar, 'height') / 5)
    expect(at(end, 'y') + at(end, 'height')).toBeCloseTo(at(bar, 'y') + at(bar, 'height'))
    expect(words('[data-end-name]')).toEqual(['nothing after 20%'])
    // Beside the last column are its names.
    expect(all('[data-end]')).toHaveLength(3)
  })

  it('has those ends on the other side in what led to an event', () => {
    const { node, words } = chartOf(BEFORE)
    const picked = node('purchase')
    const [end, bar] = [picked.querySelector('[data-end]'), picked.querySelector('[data-bar]')]

    expect(at(end, 'x') + at(end, 'width')).toBe(at(bar, 'x'))
    expect(words('[data-end-name]')).toEqual(['nothing before 13%'])
  })

  it('says on a step who did it, and for how many nothing follows', () => {
    const { node, pointAt } = chartOf(AFTER)

    expect(pointAt(node('faq_opened'))).toBe('faq_openedright afterPeople200 (20%)88 did nothing after it')
    // The end belongs to its step.
    expect(pointAt(node('faq_opened').querySelector('[data-end]') as Element)).toContain('88 did nothing')
    const led = chartOf(BEFORE)
    expect(led.pointAt(led.node('checkout_started'))).toContain('60 did nothing before it')
  })

  it.each([
    ['came back later', DID_NOT, 'More than 30 minutes went by'],
    ['more steps', GOT_THERE, 'More than 2 steps in between'],
    ['purchase', GOT_THERE, 'Already there'],
  ])('says what stands for no step: %s', (name, answer, says) => {
    const { node, pointAt } = chartOf(answer)
    expect(pointAt(node(name))).toContain(says)
  })

  it('counts people on a band, not visits', () => {
    const { all, pointAt } = chartOf(AFTER)
    const said = all('path').map(band => pointAt(band))
    expect(said).toContain('cart_added → checkout_startedPeople300')
  })

  it('tells the same without a mouse', () => {
    const { words } = chartOf(AFTER)

    expect(words('.sr-only li')).toEqual([
      'price_list_opened: 1,000 people (200 did nothing after it)',
      'cart_added, right after: 500 people (50%, 100 did nothing after it)',
      'faq_opened, right after: 200 people (20%, 88 did nothing after it)',
      '(others), right after: 100 people (10%)',
      'checkout_started, 2 after: 400 people (40%, 250 did nothing after it)',
      'price_list_opened, 2 after: 112 people (11%, 12 did nothing after it)',
      '(others), 2 after: 100 people (10%, 4 did nothing after it)',
      'price_list_opened to cart_added: 500 people',
      'cart_added to checkout_started: 300 people',
      'price_list_opened to faq_opened: 200 people',
      'faq_opened to price_list_opened: 112 people',
      'price_list_opened to (others): 100 people',
      'cart_added to (others): 100 people',
      '(others) to checkout_started: 100 people',
    ])
  })

  it('draws an event that nobody did anything after, with room for its end', () => {
    const [picked] = AFTER.result.nodes
    const alone = { ...AFTER.result, nodes: [{ ...picked, ended: picked.value }], links: [] }

    const { words, node } = chartOf({ ...AFTER, result: alone })
    expect(words('[data-end-name]')).toEqual(['nothing after 100%'])
    expect(at(node('price_list_opened').querySelector('[data-bar]'), 'height')).toBeGreaterThan(100)
  })

  // Its end is what it is about, and has to be in sight.
  it('opens at the event that the paths lead to, and stays where somebody has scrolled it to', () => {
    const { resize } = inScroller(300)
    const { nodes, links } = BEFORE.result
    const [first] = nodes
    const longer = {
      ...BEFORE.result,
      nodes: [{ ...first, id: 'before it' }, ...nodes.map(node => ({ ...node, depth: node.depth + 1 }))],
      links: [{ ...links[0], source: 'before it', target: first.id }, ...links],
    }
    const chartTo = (kind: string, result = BEFORE.result) => (
      <SankeyChart data={buildSankeyData(result, create(UserFlowQuerySchema, { before: { kind } }))} />
    )
    const { container, rerender } = render(chartTo('purchase'))
    const box = container.querySelector('.overflow-auto') as HTMLElement
    const fromEnd = () => box.scrollWidth - box.clientWidth - box.scrollLeft
    const scrollTo = (left: number) => {
      box.scrollLeft = left
      fireEvent.scroll(box)
    }
    expect(box.scrollLeft).toBeGreaterThan(100)
    expect(fromEnd()).toBe(0)
    // What else led there is on the other side.
    expect(fadedSides(box)).toEqual(['left'])

    scrollTo(box.scrollLeft - 70)
    rerender(chartTo('purchase'))
    expect(fromEnd()).toBeCloseTo(70)
    expect(fadedSides(box)).toEqual(['left', 'right'])
    const { scrollWidth } = box
    rerender(chartTo('purchase', longer))
    expect(box.scrollWidth).toBeGreaterThan(scrollWidth)
    expect(fromEnd()).toBeCloseTo(70)
    resize(320)
    expect(fromEnd()).toBeCloseTo(70)

    rerender(chartTo('signup'))
    expect(fromEnd()).toBe(0)

    scrollTo(20)
    rerender(<SankeyChart data={buildSankeyData(AFTER.result, AFTER.query)} />)
    expect(box.scrollLeft).toBe(20)
    rerender(chartTo('signup'))
    expect(fromEnd()).toBe(0)
  })

  // In a box of its own height the last steps of a full column would be out of sight.
  it('is as tall as it needs on a page, whatever its box measures, and fills a tile', () => {
    inBox(1000, 900)
    const [, , step] = AFTER.result.nodes
    const more = Array.from({ length: 12 }, (_, i) => ({ ...step, id: `1:more_${i}`, label: `more_${i}` }))
    const heightOf = (nodes: typeof more, className?: string) => {
      const data = buildSankeyData({ ...AFTER.result, nodes: [...AFTER.result.nodes, ...nodes] }, AFTER.query)
      const { container } = render(<SankeyChart data={data} className={className} />)
      expect(container.firstElementChild?.classList.contains('h-[420px]')).toBe(false)
      return at(container.querySelector('svg[role="img"]'), 'height')
    }

    expect(heightOf([])).toBe(420)
    expect(heightOf(more)).toBeGreaterThan(420)
    expect(heightOf([], 'h-full')).toBe(900)
  })

  it('has the name of an event above it where there is no room beside it', () => {
    const placeOf = (width: number) => {
      inBox(width)
      const { all, node } = chartOf(AFTER)
      const picked = node('price_list_opened')
      return {
        drawn: at(all('svg[role="img"]')[0], 'width'),
        name: at(picked.querySelector('text:not([data-end-name])'), 'y'),
        bar: at(picked.querySelector('[data-bar]'), 'y'),
      }
    }
    const [phone, tile, page] = [placeOf(360), placeOf(520), placeOf(1000)]

    expect(phone.name).toBeLessThan(phone.bar)
    expect(tile.name).toBeLessThan(tile.bar)
    // With the name beside its event, this one would have to be scrolled.
    expect(tile.drawn).toBe(520)
    expect(page.name).toBeGreaterThan(page.bar)
  })

  it('leaves the names of the last step whole where that was all it took', () => {
    const [event] = AFTER.result.nodes
    const steps = [1, 2, 3, 4, 5].map(depth => ({
      id: `${depth}`,
      depth,
      label: 'recommendation_viewed',
      value: 1000n,
    }))
    const links = steps.map(({ id, depth }) => ({
      source: depth > 1 ? `${depth - 1}` : event.id,
      target: id,
      value: 1000n,
    }))
    const result = create(UserFlowResultSchema, { nodes: [event, ...steps], links, total: 1000n })
    const names = chartOf({ ...AFTER, result }).labels()
    expect(names).toHaveLength(6)
    expect(names.filter(name => name === 'recommendation_viewed100%')).toHaveLength(1)
  })

  // A long name is wider than the room beside the next heading.
  it.each([
    ['after an event', AFTER, ['price_list_opened1,000 people']],
    ['before one', BEFORE, ['purchase800 people']],
    ['between two', GOT_THERE, ['price_list_opened360 people', 'purchase360 people']],
  ])('has an event’s name, its people and the headings each in a row of their own there: %s', (_, answer, labels) => {
    inBox(360)
    const { all } = chartOf(answer)
    const events = all('[data-node]').filter(node => labels.includes(labelOf(node)))
    expect(events.map(labelOf)).toEqual(labels)
    const [names, people] = [0, 1].map(row =>
      events.map(event => at(event.querySelectorAll('text:not([data-end-name])')[row], 'y')),
    )
    const headings = all('[data-heading]').map(heading => at(heading, 'y'))
    const bars = all('[data-bar]').map(bar => at(bar, 'y'))

    const rows = [names, people, headings, [Math.min(...bars)]]
    for (const [row, next] of [rows.slice(0, 2), rows.slice(1, 3), rows.slice(2, 4)]) {
      expect(Math.min(...next) - Math.max(...row)).toBeGreaterThanOrEqual(14)
    }
  })

  it.each(['16px', '20px'])('has room for the whole name of an event there, in type of %s', size => {
    setType(size)
    inBox(360)
    const [first, ...later] = AFTER.result.nodes
    const result = { ...AFTER.result, nodes: [{ ...first, label: 'recommendation_viewed' }, ...later] }
    expect(chartOf({ ...AFTER, result }).labels()).toContain('recommendation_viewed1,000 people')
  })

  it.each(Object.keys(LANGUAGES) as Language[])('keeps the words of an end clear of the next step in %s', language => {
    speak(language)
    inBox(360)
    const placeOf = (answer: Answer) => {
      const { all } = chartOf(answer)
      const [words] = all('[data-end-name]')
      const width = drawnWidth(words.textContent ?? '')
      const left = at(words, 'x') - (words.getAttribute('text-anchor') === 'end' ? width : 0)
      return { left, right: left + width, columns: columnsOf(all('[data-bar]')) }
    }

    const after = placeOf(AFTER)
    expect(after.right).toBeLessThan(after.columns[1])
    const before = placeOf(BEFORE)
    expect(before.left).toBeGreaterThan(before.columns[1] + 12)
  })

  it('has the words of an end beside it where there is more room', () => {
    const awayFromEnd = (answer: Answer) => {
      const { all } = chartOf(answer)
      const columns = columnsOf(all('[data-bar]'))
      const [words] = all('[data-end-name]')
      return Math.min(...[columns[0] + 12, columns[columns.length - 1]].map(end => Math.abs(at(words, 'x') - end)))
    }
    expect(awayFromEnd(AFTER)).toBeLessThan(50)
    expect(awayFromEnd(BEFORE)).toBeLessThan(50)
  })

  // A canvas can't measure digits of one width, and in that width "11%" takes up to 7px more.
  it.each([
    ['after an event', AFTER],
    ['before one', BEFORE],
    ['between two', GOT_THERE],
    ['from the start', VISITS],
  ])('draws each digit as wide as it was measured: %s', (_, answer) => {
    expect(chartOf(answer).words('text.tabular-nums, .tabular-nums text, text .tabular-nums')).toEqual([])
  })

  it('has room between two steps for a name such as product_viewed and its share, however narrow its box', () => {
    inBox(324)
    const { labels, all } = chartOf(DID_NOT)
    expect(labels()).toContain('product_viewed23%')
    const [, second, third] = columnsOf(all('[data-bar]'))
    expect(third - second).toBeLessThan(150)
  })
})

it('leaves a flow from the start of a visit as it was', () => {
  const visits = { nodes: AFTER.result.nodes, links: AFTER.result.links } as typeof AFTER.result
  const { container } = render(<SankeyChart data={buildSankeyData(visits)} />)

  expect(container.querySelectorAll('[data-heading], [data-end]')).toHaveLength(0)
  expect(container.querySelector('[data-node]')?.textContent).toBe('price_list_opened')
  expect(container.querySelector('.sr-only li')?.textContent).toContain('sessions')
})

describe('the chart of how visits start', () => {
  it('numbers its columns, and has the share of all visits beside each step', () => {
    const { words, labels } = chartOf(VISITS)

    expect(words('[data-heading]')).toEqual(['Step 1', 'Step 2', 'Step 3'])
    expect(labels()).toEqual(
      expect.arrayContaining(['page_view80%', 'app_open20%', 'price_list_opened50%', '(others)10%', 'page_view9%']),
    )
  })

  it.each(['16px', '20px'])('has what every visit starts with in full on a phone, in type of %s', size => {
    setType(size)
    inBox(324)
    const { nodes, links } = VISITS.result
    const [first, other, ...later] = nodes
    const result = {
      ...VISITS.result,
      nodes: [{ ...first, value: 1000n }, ...later],
      links: links.filter(({ source }) => source !== other.id),
    }
    expect(chartOf({ ...VISITS, result }).labels()).toContain('page_view100%')
  })

  it('starts as high in a narrow box as in a wide one, since no event has its name above it', () => {
    const topIn = (width: number) => {
      inBox(width)
      return Math.min(
        ...chartOf(VISITS)
          .all('[data-bar]')
          .map(bar => at(bar, 'y')),
      )
    }
    expect(topIn(360)).toBe(topIn(1000))
  })

  it('fades out where visits end, but beside the names of the last column', () => {
    const { node, all, words } = chartOf(VISITS)
    const first = node('page_view')
    const [end, bar] = [first.querySelector('[data-end]'), first.querySelector('[data-bar]')]

    expect(at(end, 'x')).toBe(at(bar, 'x') + at(bar, 'width'))
    expect(at(end, 'height')).toBeCloseTo(at(bar, 'height') / 4)
    expect(all('[data-end]')).toHaveLength(4)
    // No step has them all, so none has a line of its own.
    expect(words('[data-end-name]')).toEqual([])
  })

  it('fades out after the only step that visits have, on the other side of its name', () => {
    const nodes = VISITS.result.nodes.slice(0, 2).map(step => ({ ...step, ended: step.value }))
    const { node } = chartOf({ ...VISITS, result: { ...VISITS.result, nodes, links: [] } })

    for (const name of ['page_view', 'app_open']) {
      const [end, bar, text] = ['[data-end]', '[data-bar]', 'text'].map(part => node(name).querySelector(part))
      expect(at(end, 'x')).toBe(at(bar, 'x') + at(bar, 'width'))
      expect(at(end, 'height')).toBe(at(bar, 'height'))
      expect(at(text, 'x')).toBeLessThan(at(bar, 'x'))
      expect(text?.getAttribute('text-anchor')).toBe('end')
    }
  })

  it('counts visits on a step and on a band', () => {
    const { node, all, pointAt } = chartOf(VISITS)

    expect(pointAt(node('faq_opened'))).toBe('faq_openedStep 2Visits150 (15%)62 ended here')
    expect(all('path').map(band => pointAt(band))).toContain('app_open → faq_openedVisits150')
  })

  it('tells the same without a mouse', () => {
    const said = chartOf(VISITS).words('.sr-only li')

    expect(said.slice(0, 5)).toEqual([
      'page_view, Step 1: 800 visits (80%, 200 ended here)',
      'app_open, Step 1: 200 visits (20%, 50 ended here)',
      'price_list_opened, Step 2: 500 visits (50%, 100 ended here)',
      'faq_opened, Step 2: 150 visits (15%, 62 ended here)',
      '(others), Step 2: 100 visits (10%)',
    ])
    expect(said).toContain('page_view to price_list_opened: 500 visits')
  })
})
