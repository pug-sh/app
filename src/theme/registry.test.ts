import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { deltaE } from '../lib/color/cvd'
import type { Oklch } from '../lib/color/oklch'
import { BUILTINS, builtinRoots } from './builtin'
import { heatFloor } from './floors'
import { parseThemeObject, type Variant } from './format'
import { dependenciesOf, evaluate, isRoot } from './registry'
import { RESOLUTION_ORDER, resolveTokens } from './resolve'
import { TOKENS, type TokenName } from './tokens'
import { HEAT_STOPS } from './validate'

const pug = BUILTINS.pug

describe('resolution order', () => {
  it('covers every token once, each after everything it reads', () => {
    expect([...RESOLUTION_ORDER].sort()).toEqual([...TOKENS].sort())
    const position = new Map(RESOLUTION_ORDER.map((t, i) => [t, i]))
    for (const token of TOKENS) {
      for (const dep of dependenciesOf(token))
        expect(position.get(dep), `${dep} before ${token}`).toBeLessThan(position.get(token) as number)
    }
  })
})

// The order above is only as good as dependenciesOf, which states the reads by hand. Evaluating every
// formula with a get that records what it actually reads catches a read the list forgot, the one
// thing checking the order against that same list never could.
it('declares every token a formula reads', () => {
  for (const polarity of ['light', 'dark'] as const) {
    const tokens = (pug.variants[polarity] as Variant).colors as Record<TokenName, Oklch>
    for (const level of ['standard', 'high'] as const) {
      for (const token of TOKENS) {
        if (isRoot(token)) continue
        const read = new Set<TokenName>()
        evaluate(token, polarity, level, t => {
          read.add(t)
          return tokens[t]
        })
        const declared = dependenciesOf(token)
        expect(
          [...read].filter(t => !declared.includes(t)),
          `${token} (${polarity}, ${level})`,
        ).toEqual([])
      }
    }
  }
})

describe.each(['light', 'dark'] as const)('resolving %s', polarity => {
  const full = pug.variants[polarity] as Variant

  it('changes nothing about Pug, which lists every token', () => {
    const resolved = resolveTokens(full, polarity, 'standard', builtinRoots(polarity, 'standard'))
    for (const token of TOKENS) {
      expect(resolved.provenance[token]).toBe('explicit')
      expect(resolved.tokens[token]).toEqual(full.colors[token])
    }
  })

  // The formulas' parameters are measured from Pug, so applying them to Pug's roots alone must give
  // Pug back. This checks the solver and the parameter extraction, not generalisation (the sweep in
  // validate.test.ts does that).
  it('reproduces Pug from its roots alone', () => {
    const rootsOnly: Variant = {
      colors: Object.fromEntries(TOKENS.filter(isRoot).map(t => [t, full.colors[t]])),
      data: full.data,
    }
    const resolved = resolveTokens(rootsOnly, polarity, 'standard', builtinRoots(polarity, 'standard'))
    // Pug's light sea is protomaps' own, and no model for another theme's.
    const modelled = TOKENS.filter(token => !isRoot(token) && !(token === 'map-sea' && polarity === 'light'))
    for (const token of modelled) {
      const a = resolved.tokens[token]
      const b = full.colors[token] as NonNullable<typeof a>
      expect(resolved.provenance[token]).toBe('computed')
      expect(deltaE(a, b) + Math.abs(a.alpha - b.alpha), token).toBeLessThan(0.002)
    }
  })
})

describe('a partial theme', () => {
  const resolve = (colors: Record<string, string>) => {
    const parsed = parseThemeObject({ version: 1, name: 'partial', variants: { light: { colors } } })
    if (!parsed.ok) throw new Error('did not parse')
    return resolveTokens(parsed.family.variants.light, 'light', 'standard', builtinRoots('light', 'standard'))
  }

  it('carries a new primary into link and ring, re-solved as text', () => {
    const { tokens, provenance } = resolve({ primary: 'oklch(0.6 0.2 40)' })
    expect(provenance.link).toBe('computed')
    expect(tokens.link.h).toBeCloseTo(40, 6)
    expect(tokens.ring.h).toBeCloseTo(40, 6)
    expect(contrast(tokens.link, tokens.background)).toBeCloseTo(
      contrast(pug.variants.light?.colors.link as never, pug.variants.light?.colors.background as never),
      2,
    )
  })

  it('builds a surface ladder on a new background', () => {
    const { tokens } = resolve({ background: 'oklch(0.97 0.02 90)' })
    expect(tokens.card.l).toBeGreaterThan(tokens.background.l)
    expect(tokens.sidebar.l).toBeLessThan(tokens.background.l)
    expect(tokens.card.h).toBeCloseTo(90, 6)
    expect(tokens.card.c).toBeCloseTo(0.02, 6)
    expect(tokens.sidebar.c).toBeCloseTo(0.02, 6)
  })

  it('falls back to Pug for roots it leaves out', () => {
    const { tokens, provenance } = resolve({ background: 'oklch(0.97 0.02 90)' })
    expect(provenance['chart-1']).toBe('built-in')
    expect(tokens['chart-1']).toEqual(pug.variants.light?.colors['chart-1'])
  })

  it.each([
    ['light', 'oklch(0.93 0.03 80)', 'oklch(0.96 0.02 80)', 0.03, 1.19],
    ['dark', 'oklch(0.27 0.04 300)', 'oklch(0.32 0.04 300)', 0.018, 1.06],
  ] as const)(
    'gives a %s theme a soft blue sea, seated on its own card',
    (polarity, background, card, chroma, step) => {
      const parsed = parseThemeObject({
        version: 1,
        name: 'partial',
        variants: { [polarity]: { colors: { background, card } } },
      })
      if (!parsed.ok) throw new Error('did not parse')
      const { tokens } = resolveTokens(
        parsed.family.variants[polarity],
        polarity,
        'standard',
        builtinRoots(polarity, 'standard'),
      )
      expect([tokens['map-sea'].c, tokens['map-sea'].h]).toEqual([chroma, 235])
      expect(contrast(tokens['map-sea'], tokens.card)).toBeCloseTo(step, 2)
    },
  )

  it('draws the heatmap in a new primary’s hue, at Pug’s contrast against the page', () => {
    const { tokens } = resolve({ primary: 'oklch(0.6 0.2 40)' })
    const light = pug.variants.light?.colors as Record<TokenName, Oklch>
    for (const n of HEAT_STOPS) {
      const cell = tokens[`heat-${n}`]
      expect(cell.h, `heat-${n}`).toBeCloseTo(40 + light[`heat-${n}`].h - light.primary.h, 3)
      expect(contrast(cell, tokens.background)).toBeCloseTo(contrast(light[`heat-${n}`], light.background), 3)
    }
  })

  it('lifts the dark heatmap with a lighter page, so its lowest cell still sits above it', () => {
    const parsed = parseThemeObject({
      version: 1,
      name: 'partial',
      variants: { dark: { colors: { background: 'oklch(0.32 0.02 260)' } } },
    })
    if (!parsed.ok) throw new Error('did not parse')
    const { tokens } = resolveTokens(parsed.family.variants.dark, 'dark', 'standard', builtinRoots('dark', 'standard'))
    const dark = pug.variants.dark?.colors as Record<TokenName, Oklch>
    for (const n of HEAT_STOPS) {
      const cell = tokens[`heat-${n}`]
      expect(cell.l, `heat-${n}`).toBeGreaterThan(tokens.background.l)
      expect(contrast(cell, tokens.background)).toBeCloseTo(contrast(dark[`heat-${n}`], dark.background), 3)
    }
  })

  // Mid-tone greens, where Pug's dark and light heat inks both fall short of the floor.
  it.each([
    ['light', '#16a34a'],
    ['dark', '#15803d'],
  ] as const)('gives %s heat text black or white where neither of its inks reads', (polarity, fill) => {
    const parsed = parseThemeObject({
      version: 1,
      name: 'partial',
      variants: { [polarity]: { colors: { 'heat-4': fill } } },
    })
    if (!parsed.ok) throw new Error('did not parse')
    const variant = parsed.family.variants[polarity]
    const { tokens } = resolveTokens(variant, polarity, 'standard', builtinRoots(polarity, 'standard'))
    const cell = tokens['heat-4']
    const floor = heatFloor(polarity, 'standard')
    expect(Math.max(contrast(tokens['heat-ink-dark'], cell), contrast(tokens['heat-ink-light'], cell))).toBeLessThan(
      floor,
    )
    expect(contrast(tokens['heat-4-ink'], cell)).toBeGreaterThanOrEqual(floor)
    expect(tokens['heat-4-ink'].c).toBe(0)
  })

  it('keeps a dark shell as deep as Pug’s on a lighter page, and a step below a darker one', () => {
    const shellOn = (l: number) => {
      const parsed = parseThemeObject({
        version: 1,
        name: 'partial',
        variants: { dark: { colors: { background: `oklch(${l} 0.02 260)` } } },
      })
      if (!parsed.ok) throw new Error('did not parse')
      return resolveTokens(parsed.family.variants.dark, 'dark', 'standard', builtinRoots('dark', 'standard')).tokens
        .sidebar
    }
    const pugs = pug.variants.dark?.colors.sidebar as Oklch
    expect(shellOn(0.32).l).toBeLessThanOrEqual(pugs.l + 1e-6)
    expect(shellOn(0.32).h).toBeCloseTo(260, 0)
    expect(shellOn(0.12).l).toBeLessThan(0.12)
  })
})
