import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compiledThemeAtom, installedThemesAtom, themeModeAtom, themeSelectionAtom } from '@/data/theme.atoms'
import { setSeriesPalette } from '@/lib/event-colors'
import { fontAt } from '@/test/font-file'
import { speak } from '@/test/speak'
import { VIVID, wearTheme } from '@/test/wear-theme'
import { TEXT_FONTS, type TextFont } from '@/theme/fonts'
import type { SankeyGraph } from '../user-flow'
import { SankeyChart } from './sankey-chart'

const node = (id: string, name: string, stepDepth: number) => ({ id, name, stepDepth, isOthers: false })

const graph = (over: Partial<SankeyGraph>): SankeyGraph => ({
  nodes: [],
  links: [],
  droppedLinks: 0,
  collapsedNodes: 0,
  ...over,
})

// Rects are emitted in layout.nodes order, which is the order of the nodes handed in.
const hoverNode = (container: HTMLElement, index: number) => {
  const rect = container.querySelectorAll('rect')[index]
  fireEvent.mouseMove(rect, { clientX: 40, clientY: 40 })
}

const card = (container: HTMLElement) => container.querySelector('[data-slot="tooltip-panel"]')?.textContent ?? ''

const WHOLE = graph({
  nodes: [node('a0', 'home', 0), node('b1', 'pricing', 1), node('c2', 'checkout', 2)],
  links: [
    { source: 0, target: 1, value: 100, sourceName: 'home', targetName: 'pricing' },
    { source: 1, target: 2, value: 60, sourceName: 'pricing', targetName: 'checkout' },
  ],
})

describe('SankeyChart node summary', () => {
  it('names the first column an entry point', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 0)

    expect(card(container)).toContain('Entry point')
  })

  it('names the last column the end of the flow', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 2)

    expect(card(container)).toContain('Flow ends here')
  })

  it('accounts for what continued and what ended mid-flow', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 1)

    // 100 arrived, 60 continued, so 40 ended here.
    expect(card(container)).toContain('60 continued (60%)')
    expect(card(container)).toContain('40 ended')
  })

  // A node whose inbound link was dropped has inflow 0 while sitting mid-flow, and inflow === 0
  // alone is what the card reads to call something an entry point. Left unqualified it relabels a
  // step in the middle of the funnel as its start, asserting a category the data can no longer
  // establish, in the one place these figures are readable.
  it('does not call a mid-flow step an entry point when its inbound flow was dropped', () => {
    const orphanedInbound = graph({
      nodes: [node('a0', 'home', 0), node('b1', 'pricing', 1), node('c2', 'checkout', 2)],
      links: [{ source: 1, target: 2, value: 60, sourceName: 'pricing', targetName: 'checkout' }],
      droppedLinks: 1,
    })
    const { container } = render(<SankeyChart data={orphanedInbound} />)
    hoverNode(container, 1)

    expect(card(container)).toContain('pricing')
    expect(card(container)).not.toContain('Entry point')
  })

  it('does not call a mid-flow step the end of the flow when its outbound was dropped', () => {
    const orphanedOutbound = graph({
      nodes: [node('a0', 'home', 0), node('b1', 'pricing', 1), node('c2', 'checkout', 2)],
      links: [{ source: 0, target: 1, value: 100, sourceName: 'home', targetName: 'pricing' }],
      droppedLinks: 1,
    })
    const { container } = render(<SankeyChart data={orphanedOutbound} />)
    hoverNode(container, 1)

    expect(card(container)).toContain('pricing')
    expect(card(container)).not.toContain('Flow ends here')
  })
})

// useDebouncedQuery keeps the previous response while the next one is in flight, and this chart is
// rendered without a key, so the stale graph stays mounted and interactive. A stationary cursor
// fires no mousemove, so nothing corrects the hovered index, and because the server prunes top-N
// per depth, a new response legitimately reorders a column.
describe('SankeyChart hover across a refetch', () => {
  // The same three steps, but the middle column now resolves to a different event, exactly what an
  // index captured against the old layout would point at.
  const REORDERED = graph({
    nodes: [node('a0', 'home', 0), node('b1', 'signup', 1), node('c2', 'checkout', 2)],
    links: [
      { source: 0, target: 1, value: 100, sourceName: 'home', targetName: 'signup' },
      { source: 1, target: 2, value: 60, sourceName: 'signup', targetName: 'checkout' },
    ],
  })

  it('drops the hover card when the data underneath it changes', async () => {
    const { container, rerender } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 1)
    expect(card(container)).toContain('pricing')

    rerender(<SankeyChart data={REORDERED} />)

    // Not "shows signup instead": with no cursor movement there is nothing to report, so the card
    // fades out still saying what it said.
    expect(card(container)).not.toContain('signup')
    await waitFor(() => expect(card(container)).toBe(''))
  })

  // A shape that mounts draws itself in, so one that was already there has to keep its element.
  it('draws in only the ribbons a refetch adds', () => {
    const { container, rerender } = render(<SankeyChart data={WHOLE} />)
    const [first, second] = container.querySelectorAll('path')
    const steps = [...container.querySelectorAll('rect')]

    const added = graph({
      nodes: [node('a9', 'landing', 0), ...WHOLE.nodes],
      links: [
        { source: 0, target: 2, value: 200, sourceName: 'landing', targetName: 'pricing' },
        ...WHOLE.links.map(link => ({ ...link, source: link.source + 1, target: link.target + 1 })),
      ],
    })
    rerender(<SankeyChart data={added} />)

    const paths = [...container.querySelectorAll('path')]
    expect(paths).toHaveLength(3)
    expect(paths.filter(path => path === first || path === second)).toEqual([first, second])
    const rects = [...container.querySelectorAll('rect')]
    expect(rects).toHaveLength(4)
    expect(rects.filter(rect => steps.includes(rect))).toEqual(steps)
  })

  // Moving an element restarts its CSS animation, so keeping it is not enough: it has to stay put.
  it('leaves every shape in place when a refetch only swaps ranks', () => {
    const nodes = [node('a0', 'home', 0), node('b1', 'pricing', 1), node('c1', 'signup', 1)]
    const toPricing = { source: 0, target: 1, value: 100, sourceName: 'home', targetName: 'pricing' }
    const toSignup = { source: 0, target: 2, value: 60, sourceName: 'home', targetName: 'signup' }
    const { container, rerender } = render(<SankeyChart data={graph({ nodes, links: [toPricing, toSignup] })} />)
    const before = [...container.querySelectorAll('path, rect')]

    const swapped = graph({
      nodes: [nodes[0], nodes[2], nodes[1]],
      links: [
        { ...toSignup, target: 1, value: 150 },
        { ...toPricing, target: 2 },
      ],
    })
    rerender(<SankeyChart data={swapped} />)

    const after = [...container.querySelectorAll('path, rect')]
    expect(after).toHaveLength(before.length)
    after.forEach((shape, index) => {
      expect(shape).toBe(before[index])
    })

    fireEvent.mouseMove(after[0], { clientX: 40, clientY: 40 })
    expect(card(container)).toContain('home → pricing')
  })
})

describe('SankeyChart ribbons', () => {
  const stops = (container: HTMLElement, ribbon: Element) => {
    const id = ribbon.getAttribute('stroke')?.slice('url(#'.length, -1)
    const gradient = [...container.querySelectorAll('linearGradient')].find(element => element.id === id)
    return [...(gradient?.children ?? [])].map(stop => stop.getAttribute('stop-color'))
  }

  it('blends each one from the colour of the step it leaves to the one it reaches', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    const fills = [...container.querySelectorAll('rect')].map(rect => rect.getAttribute('fill'))
    const [first, second] = container.querySelectorAll('path')

    expect(stops(container, first)).toEqual([fills[0], fills[1]])
    expect(stops(container, second)).toEqual([fills[1], fills[2]])
  })

  // A level ribbon's box has no height, and a gradient sized to that box paints nothing.
  it("measures its gradients in the plot's coordinates", () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    const units = [...container.querySelectorAll('linearGradient')].map(gradient =>
      gradient.getAttribute('gradientUnits'),
    )

    expect(units).toEqual(['userSpaceOnUse', 'userSpaceOnUse'])
  })

  // url(#id) finds the first match in the page, so a shared id paints one tile in another's colours.
  it('shares no gradient between two flows on one page', () => {
    const { container } = render(
      <>
        <SankeyChart data={WHOLE} />
        <SankeyChart data={WHOLE} />
      </>,
    )
    const ids = [...container.querySelectorAll('linearGradient')].map(gradient => gradient.id)

    expect(ids).toHaveLength(4)
    expect(new Set(ids).size).toBe(4)
  })
})

describe('SankeyChart hover', () => {
  const layers = (container: HTMLElement) => {
    const [flow, lit] = container.querySelectorAll('svg > g')
    return {
      opacity: Number(flow.getAttribute('opacity')),
      names: [...(lit?.querySelectorAll('text') ?? [])].map(text => text.textContent),
      ribbons: lit?.querySelectorAll('path').length ?? 0,
    }
  }

  it('fades everything but the hovered step, its ribbons and the steps they join', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    expect(layers(container)).toEqual({ opacity: 1, names: [], ribbons: 0 })

    hoverNode(container, 0)
    const { opacity, ...lit } = layers(container)
    expect(opacity).toBeLessThan(1)
    expect(lit).toEqual({ names: ['home', 'pricing'], ribbons: 1 })
  })

  it('follows the pointer to another step, lighting what came in as well as what went on', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 0)
    hoverNode(container, 1)

    expect(layers(container)).toMatchObject({ names: ['home', 'pricing', 'checkout'], ribbons: 2 })
    expect(card(container)).toContain('60 continued')
  })

  it('comes back whole when the pointer leaves the chart straight from a shape', async () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 0)
    fireEvent.mouseLeave(container.querySelector('svg') as Element)

    expect(layers(container).opacity).toBe(1)
    await waitFor(() => expect(card(container)).toBe(''))
  })

  it('lights a hovered ribbon and its two ends', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    const ribbon = container.querySelectorAll('path')[1]
    fireEvent.mouseMove(ribbon, { clientX: 40, clientY: 40 })

    expect(layers(container)).toMatchObject({ names: ['pricing', 'checkout'], ribbons: 1 })
    const litRibbon = container.querySelectorAll('svg > g')[1].querySelector('path')
    expect(litRibbon?.getAttribute('stroke')).toBe(ribbon.getAttribute('stroke'))
    expect(card(container)).toContain('pricing → checkout')
  })

  it('comes back whole when the pointer moves off every shape', async () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    hoverNode(container, 0)
    fireEvent.mouseMove(container.querySelector('svg') as Element, { clientX: 5, clientY: 5 })

    expect(layers(container).opacity).toBe(1)
    await waitFor(() => expect(layers(container).ribbons).toBe(0))
    await waitFor(() => expect(card(container)).toBe(''))
  })
})

describe('SankeyChart accessibility', () => {
  // role="img" means assistive technology never reaches the shapes, and every ribbon and node is
  // pointer-driven, so this list is the only route to the figures without a mouse.
  it('lists every drawn transition as text, largest first', () => {
    const { container } = render(<SankeyChart data={WHOLE} />)
    const rows = [...container.querySelectorAll('.sr-only li')].map(li => li.textContent)

    expect(rows).toEqual(['home to pricing: 100 sessions', 'pricing to checkout: 60 sessions'])
  })

  it('counts steps and transitions without mispluralising a single one', () => {
    const single = graph({
      nodes: [node('a0', 'home', 0), node('b1', 'pricing', 1)],
      links: [{ source: 0, target: 1, value: 5, sourceName: 'home', targetName: 'pricing' }],
    })
    const { container } = render(<SankeyChart data={single} />)

    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('User flow: 1 transition across 2 steps')
  })
})

// A dark theme whose breakdown palette differs from Pug's: path names hash into it.
const EMBER = {
  id: 'installed-ember' as const,
  text: JSON.stringify({
    version: 1,
    name: 'Ember',
    variants: { dark: { data: { categorical: ['#ff5f5f', '#ffaf00', '#5fd7ff'] } } },
  }),
  hash: 'ember',
  installedAt: 0,
  source: 'file' as const,
}

// Two dark themes share a polarity, so node colours cached on anything but the theme revision stay
// on the first theme's palette.
describe('SankeyChart colours', () => {
  it('re-colours its nodes when switching between two dark themes', () => {
    const store = createStore()
    store.set(themeModeAtom, 'dark')
    setSeriesPalette(store.get(compiledThemeAtom).data)
    const { container } = render(
      <Provider store={store}>
        <SankeyChart data={WHOLE} />
      </Provider>,
    )
    const fill = () => container.querySelectorAll('rect')[0].getAttribute('fill')
    const pugDark = fill()

    act(() => {
      store.set(installedThemesAtom, [EMBER])
      store.set(themeSelectionAtom, { light: 'pug', dark: EMBER.id })
      setSeriesPalette(store.get(compiledThemeAtom).data)
    })

    expect(fill()).not.toBe(pugDark)
  })
})

// A name's room is counted in letters, so a font with wider ones has to count more for each.
describe('SankeyChart names', () => {
  const WIDTH = 1200
  const LONG = 'payment_method_added'
  const WIDE = 'minimum_minimum'
  const FONTS = Object.keys(TEXT_FONTS) as TextFont[]
  const widthIn = (id: TextFont, text: string) => {
    const font = fontAt(id)
    return (font.layout(text).advanceWidth / font.unitsPerEm) * 12
  }
  const renderIn = (id: TextFont, data: SankeyGraph) => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly tell: (entries: unknown[]) => void) {}
        observe = () => this.tell([{ contentRect: { width: WIDTH, height: 500 } }])
        disconnect = () => {}
      },
    )
    const store = createStore()
    wearTheme(store, {}, VIVID, { text: id })
    const { container } = render(
      <Provider store={store}>
        <SankeyChart data={data} />
      </Provider>,
    )
    const at = (element: Element) => Number(element.getAttribute('x'))
    const names = [...container.querySelectorAll('text')].map(name => ({ text: name.textContent, x: at(name) }))
    return { names, bars: [...container.querySelectorAll('g > rect')].map(at) }
  }
  afterEach(() => vi.unstubAllGlobals())

  // The first and last steps are named in the margin. Past the drawing's edge a name is cut off, with no ellipsis to
  // say so.
  it.each(FONTS.flatMap(id => [LONG, WIDE].map(name => ({ id, name }))))(
    '$name is whole in the margins in $id',
    ({ id, name }) => {
      const { names } = renderIn(
        id,
        graph({ nodes: [node('a0', name, 0), node('b1', 'pricing', 1), node('c2', name, 2)], links: WHOLE.links }),
      )
      const [first, , last] = names
      expect([first.text, last.text]).toEqual([name, name])
      expect(first.x - widthIn(id, name)).toBeGreaterThanOrEqual(0)
      expect(last.x + widthIn(id, name)).toBeLessThanOrEqual(WIDTH)
    },
  )

  it('has room for a Chinese name in the margins, whose letters are wider', () => {
    const name = '添加了一种新的付款方式'
    const { names } = renderIn(
      'inter',
      graph({ nodes: [node('a0', name, 0), node('b1', 'pricing', 1), node('c2', name, 2)], links: WHOLE.links }),
    )
    expect([names[0].text, names[2].text]).toEqual([name, name])
    expect(names[0].x - name.length * 12).toBeGreaterThanOrEqual(0)
    expect(names[2].x + name.length * 12).toBeLessThanOrEqual(WIDTH)
  })

  it.each(FONTS)('stop short of the next step in %s', id => {
    const nodes = [node('a0', 'home', 0), node('b1', `${LONG}_${LONG}_${LONG}`, 1), node('c2', 'pricing', 2)]
    const { names, bars } = renderIn(
      id,
      graph({
        nodes: [...nodes, node('d3', 'checkout', 3)],
        links: [...WHOLE.links, { source: 2, target: 3, value: 40, sourceName: 'pricing', targetName: 'checkout' }],
      }),
    )
    const { text, x } = names[1]
    expect(text).toMatch(/^payment_method_added_.*…$/)
    expect(x + widthIn(id, text)).toBeLessThan(bars[2])
  })
})

it('takes the plural of a link’s count as it is printed', () => {
  speak('ru')
  const [first, second] = WHOLE.links
  const { container } = render(<SankeyChart data={{ ...WHOLE, links: [{ ...first, value: 12_341 }, second] }} />)
  expect(container.querySelector('.sr-only li')?.textContent).toContain('12,3\u00a0тыс. сессий')
})
