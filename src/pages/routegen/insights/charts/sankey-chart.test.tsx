import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { createStore, Provider, useAtomValue } from 'jotai'
import { useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import {
  compiledThemeAtom,
  installedThemesAtom,
  themeFontsAtom,
  themeModeAtom,
  themeSelectionAtom,
} from '@/data/theme.atoms'
import { setSeriesPalette } from '@/lib/event-colors'
import { fontAt } from '@/test/font-file'
import { giveCanvas } from '@/test/give-canvas'
import { fadedSides, inBox, inScroller, shownAt } from '@/test/lay-out'
import { speak } from '@/test/speak'
import { VIVID, wearTheme } from '@/test/wear-theme'
import { TEXT_FONTS, type TextFont } from '@/theme/fonts'
import type { SankeyGraph } from '../user-flow'
import { SankeyChart } from './sankey-chart'

beforeEach(() => void giveCanvas())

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

const FONTS = Object.keys(TEXT_FONTS) as TextFont[]

// As the app does it: a theme's font is on the page only once everything has been drawn.
const FontApplier = () => {
  const { text } = useAtomValue(themeFontsAtom)
  useLayoutEffect(() => {
    document.body.style.fontFamily = `"${TEXT_FONTS[text]}", system-ui`
  }, [text])
  return null
}

const drawWith = (data: SankeyGraph, font?: TextFont) => {
  onTestFinished(() => void document.body.style.removeProperty('font-family'))
  const store = createStore()
  const wear = (text: TextFont) => wearTheme(store, {}, VIVID, { text })
  if (font) wear(font)
  const chartOf = (data: SankeyGraph) => (
    <Provider store={store}>
      <SankeyChart data={data} />
      <FontApplier />
    </Provider>
  )
  const { container, rerender } = render(chartOf(data))
  const at = (element: Element | null, name: string) => Number(element?.getAttribute(name))
  return {
    wear,
    answer: (data: SankeyGraph) => rerender(chartOf(data)),
    box: container.querySelector('.overflow-auto') as HTMLElement,
    drawn: () => at(container.querySelector('svg[role="img"]'), 'width'),
    bars: () => [...container.querySelectorAll('g > rect')].map(bar => at(bar, 'x')),
    names: () =>
      [...container.querySelectorAll('text')].map(name => ({ text: name.textContent ?? '', x: at(name, 'x') })),
  }
}

// Six steps, and the long name of each is a little wider than the room between two of them.
const RECOMMENDED = 'recommendation_viewed'
const SIX = graph({
  nodes: Array.from({ length: 6 }, (_, step) => [
    node(`a${step}`, RECOMMENDED, step),
    node(`b${step}`, 'search', step),
  ]).flat(),
  links: Array.from({ length: 10 }, (_, i) => {
    const [sourceName, targetName] = i % 2 ? ['search', 'search'] : [RECOMMENDED, RECOMMENDED]
    return { source: i, target: i + 2, value: i % 2 ? 50 : 100, sourceName, targetName }
  }),
})

describe('SankeyChart names', () => {
  const WIDTH = 1200
  const LONG = 'payment_method_added'
  const WIDE = 'minimum_minimum'
  const widthIn = (id: TextFont, text: string) => {
    const font = fontAt(id)
    return (font.layout(text).advanceWidth / font.unitsPerEm) * 12
  }
  beforeEach(() => void inBox(WIDTH))

  // The first and last steps are named in the margin. Past the drawing's edge a name is cut off, with no ellipsis to
  // say so.
  it.each(FONTS.flatMap(id => [LONG, WIDE].map(name => ({ id, name }))))(
    '$name is whole in the margins in $id',
    ({ id, name }) => {
      const nodes = [node('a0', name, 0), node('b1', 'pricing', 1), node('c2', name, 2)]
      const [first, , last] = drawWith(graph({ nodes, links: WHOLE.links }), id).names()
      expect([first.text, last.text]).toEqual([name, name])
      expect(first.x - widthIn(id, name)).toBeGreaterThanOrEqual(0)
      expect(last.x + widthIn(id, name)).toBeLessThanOrEqual(WIDTH)
    },
  )

  it('has room for a Chinese name in the margins, whose letters are wider', () => {
    const name = '添加了一种新的付款方式'
    const nodes = [node('a0', name, 0), node('b1', 'pricing', 1), node('c2', name, 2)]
    const names = drawWith(graph({ nodes, links: WHOLE.links })).names()
    expect([names[0].text, names[2].text]).toEqual([name, name])
    expect(names[0].x - name.length * 12).toBeGreaterThanOrEqual(0)
    expect(names[2].x + name.length * 12).toBeLessThanOrEqual(WIDTH)
  })

  it.each(FONTS)('stop short of the next step in %s, and no sooner than they have to', id => {
    const nodes = [node('a0', 'home', 0), node('b1', `${LONG}_${LONG}_${LONG}`, 1), node('c2', 'pricing', 2)]
    const { names, bars } = drawWith(
      graph({
        nodes: [...nodes, node('d3', 'checkout', 3)],
        links: [...WHOLE.links, { source: 2, target: 3, value: 40, sourceName: 'pricing', targetName: 'checkout' }],
      }),
      id,
    )
    const { text, x } = names()[1]
    expect(text).toMatch(/^payment_method_added_.*…$/)
    const left = bars()[2] - x - widthIn(id, text)
    expect(left).toBeGreaterThan(5)
    // The gap to the next step, and one letter more would have been in it.
    expect(left).toBeLessThan(18)
  })

  it('are measured again in the font that another theme brings', () => {
    const { wear, names } = drawWith(SIX, 'figtree')
    const inFigtree = names()
    act(() => void wear('space-grotesk'))
    expect(names()).not.toEqual(inFigtree)
    expect(names()).toEqual(drawWith(SIX, 'space-grotesk').names())
  })

  // A browser downloads a font once something is drawn in it, and each of its alphabets from a file of its own.
  const giveFonts = () => {
    const canvas = giveCanvas()
    const asked: { font: string; text: string; come: () => void }[] = []
    const load = (font: string, text: string) => new Promise<void>(come => void asked.push({ font, text, come }))
    Object.defineProperty(document, 'fonts', { configurable: true, value: Object.assign(new EventTarget(), { load }) })
    onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
    return {
      download: () => {
        canvas.standIn = 20
      },
      arrive: (id: TextFont, letter: string) =>
        act(async () => {
          canvas.standIn = undefined
          for (const { font, text, come } of asked) if (font.includes(TEXT_FONTS[id]) && text.includes(letter)) come()
        }),
    }
  }

  it('are measured again once their font has loaded, and so are those of a later answer', async () => {
    const { download, arrive } = giveFonts()
    download()
    const { names, answer } = drawWith(SIX)
    expect(names()[0].text).toMatch(/^recom.*…$/)
    await arrive('inter', 'r')
    expect(names()[0].text).toBe(RECOMMENDED)
    expect(names()).toEqual(drawWith(SIX).names())

    const inRussian = { ...SIX, nodes: SIX.nodes.map(node => ({ ...node, name: 'оплата_прошла' })) }
    download()
    answer(inRussian)
    expect(names()[0].text).toMatch(/^опла.*…$/)
    await arrive('inter', 'о')
    expect(names()[0].text).toBe('оплата_прошла')
    expect(names()).toEqual(drawWith(inRussian).names())
  })

  it('are measured again once the font of another theme has loaded', async () => {
    const { download, arrive } = giveFonts()
    const { wear, names } = drawWith(SIX, 'figtree')
    download()
    act(() => void wear('space-grotesk'))
    await arrive('space-grotesk', 'r')
    expect(names()).toEqual(drawWith(SIX, 'space-grotesk').names())
  })
})

describe('SankeyChart in a box that is a little too narrow', () => {
  const longNames = ({ names }: ReturnType<typeof drawWith>) =>
    names().flatMap(({ text }) => (text.startsWith('recom') ? [text] : []))

  it.each([
    ['1440px', 1085],
    ['1366px', 1011],
  ])('has all of its six steps in sight in a window of %s', (_, width) => {
    inBox(width)
    expect(drawWith(SIX).drawn()).toBe(width)
  })

  it('gives the outer names no more room than the others only where it needs to', () => {
    inBox(1085)
    const [first, second, ...others] = longNames(drawWith(SIX))
    expect([first, others.at(-1)]).toEqual([RECOMMENDED, RECOMMENDED])
    expect(second).toMatch(/…$/)

    inBox(1011)
    const all = longNames(drawWith(SIX))
    expect(all).toHaveLength(6)
    expect(new Set(all).size).toBe(1)
    expect(all[0]).toMatch(/^recommendation_.*…$/)
  })

  it('gives them what short names at the other end leave', () => {
    inBox(950)
    const nodes = SIX.nodes.map(node => (node.stepDepth === 0 ? { ...node, name: 'search' } : node))
    const all = longNames(drawWith({ ...SIX, nodes }))
    expect(all).toHaveLength(5)
    expect(new Set(all).size).toBe(1)
    expect(all[0]).toMatch(/…$/)
  })

  it('scrolls once even that is too little, with the outer names whole again', () => {
    inBox(900)
    const chart = drawWith(SIX)
    expect(chart.drawn()).toBeGreaterThan(900)
    const names = longNames(chart)
    expect([names[0], names.at(-1)]).toEqual([RECOMMENDED, RECOMMENDED])
  })

  // Their type is in rem, so the browser's font size setting scales it.
  it('has its steps further apart for larger type', () => {
    onTestFinished(() => void document.documentElement.style.removeProperty('font-size'))
    inBox(900)
    const usual = drawWith(SIX)
    document.documentElement.style.fontSize = '20px'
    const large = drawWith(SIX)
    expect(large.drawn()).toBeGreaterThan(usual.drawn() * 1.1)
    expect(longNames(large)[1].length).toBeGreaterThanOrEqual(longNames(usual)[1].length)
  })
})

describe('SankeyChart edges', () => {
  const scrollTo = (box: HTMLElement, left: number) => {
    box.scrollLeft = left
    fireEvent.scroll(box)
  }

  it('fade out at the sides where it goes on, and not at its ends', () => {
    inScroller(900)
    const { box, drawn } = drawWith(SIX)
    expect(fadedSides(box)).toEqual(['right'])
    scrollTo(box, 50)
    expect(fadedSides(box)).toEqual(['left', 'right'])
    scrollTo(box, drawn() - 900)
    expect(fadedSides(box)).toEqual(['left'])
    // What a browser can leave at the end, since it rounds what a box holds and what it shows each by itself.
    scrollTo(box, drawn() - 900.6)
    expect(fadedSides(box)).toEqual(['left'])
  })

  it('fade out both ways at once where a tile is too small for it', () => {
    inScroller(400, 200)
    const { box } = drawWith(SIX)
    expect(fadedSides(box).sort()).toEqual(['bottom', 'right'])
  })

  // Those of a Mac lie over the chart, and take no room.
  it('fade out before the scrollbars, which are whole from end to end', () => {
    inScroller(400, 200, 12)
    const { box } = drawWith(SIX)
    const along = (length: number) => Array.from({ length: length / 2 }, (_, i) => i * 2 + 1)
    const look = (left: number, top: number) => {
      box.scrollTop = top
      scrollTo(box, left)
      const shown = [...along(412).map(x => shownAt(box, x, 206)), ...along(212).map(y => shownAt(box, 406, y))]
      return { sides: fadedSides(box).sort(), leastOfBars: Math.min(...shown) }
    }
    expect(look(0, 0)).toEqual({ sides: ['bottom', 'right'], leastOfBars: 1 })
    expect(look(40, 40)).toEqual({ sides: ['bottom', 'left', 'right', 'top'], leastOfBars: 1 })
    expect(look(box.scrollWidth - 400, box.scrollHeight - 200)).toEqual({ sides: ['left', 'top'], leastOfBars: 1 })
  })

  it('fade out to the very end at a side without a scrollbar', () => {
    inScroller(900, undefined, 12)
    const { box } = drawWith(SIX)
    expect(shownAt(box, 899.5, 100)).toBeLessThan(0.05)
    expect(shownAt(box, 899.5, box.clientHeight + 6)).toBe(1)
  })

  // Or what is under the last pixel before it would show as a line.
  it('leave nothing of the chart beside a scrollbar that begins between two pixels of the screen', () => {
    inScroller(400, 200, 12)
    const { box } = drawWith(SIX)
    expect(shownAt(box, 400.5, 100)).toBeLessThan(0.05)
    expect(shownAt(box, 200, 200.5)).toBeLessThan(0.05)
  })

  it('stop fading once their box has room for all of it', () => {
    const { resize } = inScroller(900)
    const { box } = drawWith(SIX)
    expect(fadedSides(box)).toEqual(['right'])
    resize(1400)
    expect(fadedSides(box)).toEqual([])
  })
})

it('takes the plural of a link’s count as it is printed', () => {
  speak('ru')
  const [first, second] = WHOLE.links
  const { container } = render(<SankeyChart data={{ ...WHOLE, links: [{ ...first, value: 12_341 }, second] }} />)
  expect(container.querySelector('.sr-only li')?.textContent).toContain('12,3\u00a0тыс. сессий')
})
