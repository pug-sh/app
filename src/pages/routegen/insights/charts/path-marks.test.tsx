import { create } from '@bufbuild/protobuf'
import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { UserFlowQuerySchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getSeriesColor } from '@/lib/event-colors'
import { inBox } from '@/test/lay-out'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, labelOf, VISITS } from '@/test/path-answers'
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

// With room for every name.
beforeEach(() => inBox(1000))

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
    let width = 300
    const { resize } = inBox(width)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
      return at(this.querySelector('svg[role="img"]'), 'width')
    })
    onTestFinished(() => void vi.restoreAllMocks())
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

    scrollTo(box.scrollLeft - 70)
    rerender(chartTo('purchase'))
    expect(fromEnd()).toBe(70)
    const { scrollWidth } = box
    rerender(chartTo('purchase', longer))
    expect(box.scrollWidth).toBeGreaterThan(scrollWidth)
    expect(fromEnd()).toBe(70)
    width = 320
    resize(width)
    expect(fromEnd()).toBe(70)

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
    const [phone, tile, page] = [placeOf(360), placeOf(600), placeOf(1000)]

    expect(phone.name).toBeLessThan(phone.bar)
    expect(tile.name).toBeLessThan(tile.bar)
    // With the name beside its event, this one would have to be scrolled.
    expect(tile.drawn).toBe(600)
    expect(page.name).toBeGreaterThan(page.bar)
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
