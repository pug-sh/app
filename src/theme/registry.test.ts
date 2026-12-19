import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { deltaE } from '../lib/color/cvd'
import type { Oklch } from '../lib/color/oklch'
import { BUILTINS, builtinRoots } from './builtin'
import { parseThemeObject, type Variant } from './format'
import { dependenciesOf, evaluate, isRoot } from './registry'
import { RESOLUTION_ORDER, resolveTokens } from './resolve'
import { type Polarity, TOKENS, type TokenName } from './tokens'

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
    for (const token of TOKENS) {
      if (isRoot(token)) continue
      const a = resolved.tokens[token]
      const b = full.colors[token] as NonNullable<typeof a>
      expect(resolved.provenance[token]).toBe('computed')
      expect(deltaE(a, b) + Math.abs(a.alpha - b.alpha), token).toBeLessThan(0.002)
    }
  })
})

describe('a partial theme', () => {
  const resolve = (colors: Record<string, string>, polarity: Polarity = 'light') => {
    const parsed = parseThemeObject({ version: 1, name: 'partial', variants: { [polarity]: { colors } } })
    if (!parsed.ok) throw new Error('did not parse')
    return resolveTokens(parsed.family.variants[polarity], polarity, 'standard', builtinRoots(polarity, 'standard'))
  }

  // Pug's dark good and warning text sit far past AAA. Solved to that on a pale dark canvas, they come out white.
  it('keeps status text coloured on a pale dark canvas', () => {
    const { tokens } = resolve({ background: 'oklch(0.36 0 0)' }, 'dark')
    expect(tokens.positive.c).toBeGreaterThan(0.1)
    expect(tokens.caution.c).toBeGreaterThan(0.05)
  })

  // Pug's link and ring are grey, so they can't say how much of a new primary's colour to keep: all of it.
  it('carries a new primary into link and ring, in its own colour', () => {
    const { tokens, provenance } = resolve({ primary: 'oklch(0.6 0.2 40)' })
    expect(provenance.link).toBe('computed')
    for (const token of ['link', 'ring'] as const) {
      expect(tokens[token].h).toBeCloseTo(40, 6)
      expect(tokens[token].c).toBeGreaterThan(0.1)
    }
    expect(contrast(tokens.link, tokens.background)).toBeCloseTo(5, 2)
  })

  it('takes a primary that reads as text as the link, unchanged', () => {
    const { tokens } = resolve({ primary: 'oklch(0.45 0.15 150)' })
    expect(tokens.link).toEqual(tokens.primary)
  })

  it('builds a surface ladder on a new background', () => {
    const { tokens } = resolve({ background: 'oklch(0.97 0.02 90)' })
    expect(tokens.card.l).toBeCloseTo(tokens.background.l, 6)
    expect(tokens.sidebar.l).toBeLessThan(tokens.background.l)
    expect(tokens.card.h).toBeCloseTo(90, 6)
    // Pug's white canvas has no chroma to scale from, so the steps keep the canvas's tint.
    expect(tokens.card.c).toBeCloseTo(0.02, 6)
    expect(tokens.sidebar.c).toBeCloseTo(0.02, 6)
  })

  it('falls back to Pug for roots it leaves out', () => {
    const { tokens, provenance } = resolve({ background: 'oklch(0.97 0.02 90)' })
    expect(provenance['chart-1']).toBe('built-in')
    expect(tokens['chart-1']).toEqual(pug.variants.light?.colors['chart-1'])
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
