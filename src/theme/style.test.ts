import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { fromHex, toHex } from '../lib/color/oklch'
import { formatColor } from '../lib/color/parse'
import { BUILTINS } from './builtin'
import { compileVariant } from './compile'
import { parseThemeObject } from './format'
import { onScreen, type StyleSpec, statTileAt } from './style'
import { ACCESS_MODES, type AccessMode, type Polarity, STANDARD_ACCESS } from './tokens'

const [, HIGH, COLOURBLIND, BOTH] = ACCESS_MODES

// Sundown's own colours: orange first, a blue that all but repeats chart-1 second, and a red.
const COLORS = {
  background: 'oklch(0.99 0.005 75)',
  card: 'oklch(1 0 0)',
  foreground: 'oklch(0.27 0.09 265)',
  'muted-foreground': 'oklch(0.44 0.07 263)',
  'chart-1': 'oklch(0.56 0.23 261)',
  negative: 'oklch(0.435 0.175 24)',
}
const CATEGORICAL = ['#ca4800', '#096af7', '#8149f5', '#007ab6', '#a96300', '#cb0025', '#143888', '#7b3c17']
const BRIGHT = ['#ff7a1f', '#2b7dff', '#9468ff', '#17b1f7', '#f7a814', '#ff5166', '#4a68d8', '#d98247']
const EVERY: StyleSpec = { page: 'inset', tiles: 'card', stats: 'filled', line: 3, area: 0.42, bars: 0.45, icons: 1.25 }

const compile = (
  variant: { colors?: Record<string, string>; data?: object; style?: StyleSpec },
  { polarity = 'light', access = STANDARD_ACCESS, contrast: level = 'standard' as 'standard' | 'high' } = {} as {
    polarity?: Polarity
    access?: AccessMode
    contrast?: 'standard' | 'high'
  },
) => {
  const parsed = parseThemeObject({ version: 1, name: 'Vivid', contrast: level, variants: { [polarity]: variant } })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  return compileVariant({ id: 'vivid', builtin: false, family: parsed.family, polarity, access })
}
const vivid = (style: StyleSpec, options?: Parameters<typeof compile>[1]) =>
  compile({ colors: COLORS, data: { categorical: CATEGORICAL, bright: BRIGHT }, style }, options)

const TODAY = { page: 'full', tiles: 'outline', stats: [], line: null, area: null, bars: 0.2, icons: 2 }

it.each(['light', 'dark'] as const)('draws Pug %s edge to edge and at every other default, in every mode', polarity => {
  for (const access of ACCESS_MODES) {
    expect(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity, access }).style).toEqual(TODAY)
  }
})

it('draws a theme that sets nothing as Pug does', () => {
  expect(compile({ colors: COLORS }).style).toEqual(TODAY)
})

describe('modes', () => {
  // Page and card are both white there, so a card without an outline would have no edge at all.
  it.each([
    ['high contrast', HIGH],
    ['both at once', BOTH],
  ])('keeps the frame and the line in %s, and nothing else', (_, access) => {
    const { style, data } = vivid(EVERY, { access })
    expect(style).toEqual({ ...TODAY, page: 'inset', line: 3 })
    expect([...data.categorical, ...Object.values(data.events)].filter(c => c.ink)).toEqual([])
  })

  // A thin line is a matter of looks, and whoever picks high contrast needs to see it.
  it('draws no line thinner than Pug’s in high contrast', () => {
    for (const access of [HIGH, BOTH]) {
      expect(vivid({ line: 0.6 }, { access }).style.line).toBeNull()
      expect(vivid({ line: 1.5 }, { access }).style.line).toBeNull()
      expect(vivid({ line: 2.5 }, { access }).style.line).toBe(2.5)
    }
    expect(vivid({ line: 1.5 }).style.line).toBe(1.5)
    expect(vivid({ line: 1.5 }, { access: COLOURBLIND }).style.line).toBe(1.5)
  })

  it('keeps everything but the brighter colours in colourblind-safe', () => {
    const { style, data } = vivid({ ...EVERY, stats: 'lines' }, { access: COLOURBLIND })
    expect(style).toMatchObject({ page: 'inset', tiles: 'card', line: 3, area: 0.42, bars: 0.45, icons: 1.25 })
    expect(style.stats.length).toBeGreaterThan(3)
    expect([...data.categorical, ...Object.values(data.events)].filter(c => c.ink)).toEqual([])
  })

  // It draws in high contrast at either setting, and says its colours are already right for it.
  it('keeps the same of a file marked high contrast at every setting, and its colours as written', () => {
    for (const access of [STANDARD_ACCESS, HIGH]) {
      const { style, data } = vivid(EVERY, { access, contrast: 'high' })
      expect(style).toEqual({ ...TODAY, page: 'inset', line: 3 })
      expect(data.categorical[0]).toMatchObject({ line: '#ff7a1f', ink: '#ca4800' })
    }
  })
})

describe('on a screen', () => {
  const thin = vivid({ line: 0.6, area: 0.1, icons: 1.25 }).style

  // A coarser screen can't draw it thinner, only fainter.
  it.each([
    [1, 1],
    [1.5, 2 / 3],
    [2, 0.6],
    [3, 0.6],
  ])('draws a line of 0.6 at least one of its pixels wide, at a ratio of %d', (ratio, drawn) => {
    expect(onScreen(thin, ratio).line).toBeCloseTo(drawn, 10)
  })

  // Zoomed out, one of the screen's pixels is wider than one of the page's, and would pass a line of 1.
  it('never draws it thicker than 1px', () => {
    expect(onScreen(thin, 0.5).line).toBe(1)
  })

  it.each([0, -1, Number.NaN])('draws it at 1px on a screen that gives its ratio as %d', ratio => {
    expect(onScreen(thin, ratio).line).toBe(1)
  })

  it('changes nothing but the line', () => {
    expect(onScreen(thin, 1)).toEqual({ ...thin, line: 1 })
  })

  // The same object, so that nothing reading it draws again.
  it.each([1, 1.5, 3, null])('leaves a line of %s alone on every screen', line => {
    const style = { ...thin, line }
    for (const ratio of [0.5, 1, 1.5, 2, 3, Number.NaN]) expect(onScreen(style, ratio)).toBe(style)
  })

  it('leaves a thin line alone where the screen can draw it', () => {
    expect(onScreen(thin, 2)).toBe(thin)
  })
})

describe('stat tile colours', () => {
  const lines = (compiled: ReturnType<typeof compile>, count = 6) =>
    Array.from({ length: count }, (_, i) => statTileAt(compiled.style, i)?.color.line)

  it('leads with chart-1, then the chart colours in order, without its twin or a red', () => {
    expect(lines(vivid({ stats: 'lines' }))).toEqual(['#1067f8', '#ff7a1f', '#9468ff', '#17b1f7', '#f7a814', '#4a68d8'])
  })

  it('has none where stat tiles are plain', () => {
    expect(statTileAt(vivid({}).style, 0)).toBeUndefined()
  })

  // A short list goes round again. Reds and repeats can leave only chart-1.
  it.each([
    ['three colours', ['#ca4800', '#096af7', '#8149f5'], ['#1067f8', '#ca4800', '#8149f5', '#1067f8']],
    ['nothing but reds', ['#cb0025', '#d0102a', '#b8001f'], ['#1067f8', '#1067f8']],
    ['one colour throughout', ['#096af7', '#096af7', '#096af7'], ['#1067f8', '#096af7']],
  ])('still gives every tile a colour with %s', (_, categorical, expected) => {
    const compiled = compile({ colors: COLORS, data: { categorical }, style: { stats: 'filled' } })
    expect(lines(compiled).slice(0, expected.length)).toEqual(expected)
    expect(lines(compiled)).not.toContain(undefined)
  })

  it('keeps a grey, which is no hue at all, however close its hue is to red', () => {
    const compiled = compile({
      colors: COLORS,
      data: { categorical: ['oklch(0.45 0.02 24)', '#096af7', '#8149f5'] },
      style: { stats: 'lines' },
    })
    expect(lines(compiled, 3)[1]).toMatch(/^#/)
    expect(new Set(lines(compiled, 3)).size).toBe(3)
  })

  it('fills no tile unless the theme asks', () => {
    expect(vivid({ stats: 'lines' }).style.stats.some(t => t.fill)).toBe(false)
  })
})

// signup is this card's own colour, and clears the page.
it('draws an event to be seen on a card only where the tiles are cards', () => {
  const signup = (style: StyleSpec) =>
    compile(
      {
        colors: { background: '#101011', card: '#334155' },
        data: { categorical: CATEGORICAL, bright: BRIGHT },
        style,
      },
      { polarity: 'dark' },
    ).data.events.signup.line
  expect(signup({})).toBe('#334155')
  expect(contrast(fromHex(signup({ tiles: 'card' })), fromHex('#334155'))).toBeGreaterThanOrEqual(1.8)
})

describe('filled stat tiles', () => {
  // White is 3.95:1 on this grey. The ink is 4.52:1, and 4.496:1 as the hex that gets drawn.
  it('measures the picked ink as it will be drawn', () => {
    const colors = { ...COLORS, foreground: 'oklch(0.206835 0 0)', 'chart-1': '#808080' }
    const { fill } = compile({ colors, style: { stats: 'filled' } }).style.stats[0]
    if (!fill) throw new Error('a tile without its fill')
    expect(fill.picked.ground).toBe('#808080')
    expect(contrast(fromHex(fill.picked.ink), fromHex(fill.picked.ground))).toBeGreaterThanOrEqual(4.5)
  })

  // Canvases from the sweep in validate.test.ts, each with the card the registry gives it.
  const canvases = (['light', 'dark'] as const).flatMap(polarity =>
    (polarity === 'light' ? [0.9, 0.95, 1] : [0.12, 0.2, 0.28, 0.36]).flatMap(l =>
      [0, 120, 240].map(h => ({ polarity, background: formatColor({ l, c: 0.03, h, alpha: 1 }) })),
    ),
  )

  it.each(canvases)('keeps every label readable on $polarity $background', ({ polarity, background }) => {
    for (const access of [STANDARD_ACCESS, COLOURBLIND]) {
      const { style, tokens } = compile(
        { colors: { background }, data: { categorical: CATEGORICAL }, style: { stats: 'filled' } },
        { polarity, access },
      )
      expect(style.stats.length).toBeGreaterThan(3)
      for (const { fill } of style.stats) {
        if (!fill) throw new Error('a tile without its fill')
        const ground = fromHex(fill.ground)
        expect(contrast(fromHex(fill.label), ground)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(tokens.foreground, ground)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(fromHex(fill.picked.ink), fromHex(fill.picked.ground))).toBeGreaterThanOrEqual(4.5)
        // Far enough from a plain card to be seen as a colour, whatever the theme's greys.
        expect(contrast(tokens.card, ground)).toBeCloseTo(4 / 3, 1)
      }
    }
  })

  it('leaves the label the theme’s own grey where that reads, and darkens it where it doesn’t', () => {
    const own = vivid({ stats: 'filled' })
    expect(own.style.stats.map(t => t.fill?.label)).toEqual(
      own.style.stats.map(() => toHex(own.tokens['muted-foreground'])),
    )
    // Pug's grey is 5:1 on white, which no tint worth having leaves readable.
    const { 'muted-foreground': _, ...greyLeftOut } = COLORS
    const { style, tokens } = compile({ colors: greyLeftOut, data: { categorical: CATEGORICAL }, style: EVERY })
    for (const { fill } of style.stats) {
      expect(fromHex(fill?.label as string).l).toBeLessThan(tokens['muted-foreground'].l)
    }
  })

  it('fills the picked tile in the shade white text reads on', () => {
    const [first, second] = vivid({ stats: 'filled' }).style.stats
    expect(first.fill?.picked).toEqual({ ground: '#1067f8', ink: '#ffffff' })
    expect(second.fill?.picked).toEqual({ ground: '#ca4800', ink: '#ffffff' })
  })

  it('puts dark text on a picked tile too light for white', () => {
    const { style, tokens } = compile(
      {
        colors: { background: 'oklch(0.185 0.012 264)', 'chart-1': 'oklch(0.71 0.153 256)' },
        data: { categorical: ['#ff8a3b', '#ffc758', '#6ddbff'] },
        style: { stats: 'filled' },
      },
      { polarity: 'dark' },
    )
    for (const { fill } of style.stats) {
      expect(contrast(fromHex(fill?.picked.ink as string), tokens.background)).toBeLessThan(1.1)
    }
  })
})
