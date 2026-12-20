import { composite, contrast } from '../lib/color/contrast'
import { normHue, type Oklch } from '../lib/color/oklch'
import { builtinRoots } from './builtin'
import { bisectLightness, solveFitted, solveLightness } from './solve'
import { type Contrast, POLARITIES, type Polarity, TOKENS, type TokenName } from './tokens'

// The token registry: how every token a theme leaves out is computed from the ones it set (VSCode's
// colour-registry model). Standard-contrast parameters are measured from Pug at load, so applying the
// formulas to Pug's own roots reproduces Pug. High contrast never sits below standard: each target is
// the higher of its tier's level and 115% of Pug's own ratio. The levels are the spec's APCA Lc
// 90 / 75 / 60 in WCAG terms (12:1 body, 7:1 secondary, 4.5:1 faint) plus headroom, because an ink
// solved for one ground also lands on others a step lighter.

export type Tier = 'body' | 'secondary' | 'faint' | 'nonText'

export type Rule =
  | { f: 'root' }
  | { f: 'ref'; of: TokenName }
  | { f: 'shift'; base: TokenName; absoluteChroma?: true; pugsDepth?: true }
  | { f: 'ink'; ground: TokenName; also?: TokenName[]; tier: Tier; capToBody?: true; allHues?: true }
  | { f: 'textFrom'; source: TokenName; ground: TokenName; tier: Tier; keep?: true }
  | { f: 'hueText'; hue: number; tier: Tier }
  | { f: 'onFill'; fill: TokenName }
  | { f: 'translucent'; ground: TokenName }
  | { f: 'pick'; cell: TokenName; a: TokenName; b: TokenName }

// A root is a token's whole definition or nothing: a per-mode or high-contrast branch always computes.
type Formula = Exclude<Rule, { f: 'root' }>
type Def = Rule | { light: Formula; dark: Formula; high?: Formula }

const root: Rule = { f: 'root' }
const ref = (of: TokenName): Formula => ({ f: 'ref', of })
const shift = (base: TokenName): Formula => ({ f: 'shift', base })
// `also`: the other grounds the ink lands on. It's solved for the worst of them.
const ink = (ground: TokenName, tier: Tier, also?: TokenName[]): Formula => ({
  f: 'ink',
  ground,
  tier,
  ...(also && { also }),
})
const textFrom = (source: TokenName, tier: Tier = 'secondary'): Formula => ({
  f: 'textFrom',
  source,
  ground: 'background',
  tier,
})
const pick = (cell: TokenName): Formula => ({ f: 'pick', cell, a: 'heat-ink-dark', b: 'heat-ink-light' })

const RULES: Record<TokenName, Def> = {
  background: root,
  foreground: ink('background', 'body', ['card', 'popover']),
  card: shift('background'),
  'card-foreground': ink('card', 'body'),
  popover: shift('background'),
  'popover-foreground': ink('popover', 'body'),
  primary: root,
  'primary-foreground': { f: 'onFill', fill: 'primary' },
  // Pug's link is its primary, so its ratio is body text's: a primary that reads clear of AA is the link as it
  // is, and one that doesn't is solved to that in its own hue. High contrast still starts from Pug's ratio.
  link: { f: 'textFrom', source: 'primary', ground: 'background', tier: 'secondary', keep: true },
  secondary: shift('background'),
  'secondary-foreground': { f: 'ink', ground: 'secondary', tier: 'secondary', capToBody: true },
  muted: ref('secondary'),
  'muted-foreground': ink('background', 'secondary', ['card', 'popover', 'muted']),
  faint: ink('background', 'faint', ['card', 'popover']),
  accent: { light: ref('secondary'), dark: shift('background') },
  'accent-foreground': { f: 'ink', ground: 'accent', tier: 'secondary', capToBody: true },
  destructive: root,
  'destructive-foreground': { f: 'onFill', fill: 'destructive' },
  border: {
    light: shift('background'),
    dark: { f: 'translucent', ground: 'background' },
    high: ink('background', 'nonText'),
  },
  input: { light: ref('border'), dark: shift('background'), high: ref('border') },
  ring: textFrom('primary', 'nonText'),
  success: root,
  warning: root,
  positive: textFrom('success'),
  caution: textFrom('warning'),
  negative: textFrom('destructive'),
  'chart-1': root,
  'chart-2': root,
  'chart-3': root,
  'chart-4': root,
  'chart-5': root,
  // Dark's shell sits no lighter than Pug's: on a lighter page the step widens, so the panel still reads as one.
  sidebar: { light: shift('background'), dark: { f: 'shift', base: 'background', pugsDepth: true } },
  'sidebar-foreground': ink('sidebar', 'body'),
  'sidebar-primary': ref('primary'),
  'sidebar-primary-foreground': ref('primary-foreground'),
  'sidebar-accent': shift('sidebar'),
  'sidebar-accent-foreground': ink('sidebar-accent', 'body'),
  'sidebar-border': {
    light: shift('background'),
    dark: { f: 'translucent', ground: 'background' },
    high: ref('border'),
  },
  'sidebar-ring': ref('ring'),
  // The hover dot's halo, a step off the canvas.
  'chart-background': shift('background'),
  'chart-foreground': ink('background', 'nonText'),
  'chart-foreground-muted': ink('background', 'nonText'),
  'chart-label': ink('background', 'secondary', ['chart-background']),
  'chart-line-primary': ref('chart-1'),
  'chart-line-secondary': ref('chart-2'),
  'chart-crosshair': root,
  'chart-grid': {
    light: shift('background'),
    dark: { f: 'translucent', ground: 'background' },
    high: ref('border'),
  },
  'chart-brush-border': ref('chart-grid'),
  'chart-tooltip-background': ref('popover'),
  'chart-tooltip-foreground': ref('popover-foreground'),
  'chart-tooltip-muted': ref('muted-foreground'),
  'chart-marker-background': shift('background'),
  'chart-marker-border': shift('chart-marker-background'),
  'chart-marker-foreground': ink('chart-marker-background', 'secondary'),
  'chart-scale-01': root,
  'chart-scale-02': root,
  'chart-scale-03': root,
  'chart-scale-04': root,
  'chart-scale-05': root,
  'chart-scale-pattern-color': root,
  'heat-1': root,
  'heat-2': root,
  'heat-3': root,
  'heat-4': root,
  'heat-5': root,
  'heat-6': root,
  'heat-7': root,
  'heat-ink-dark': root,
  'heat-ink-light': root,
  'heat-1-ink': pick('heat-1'),
  'heat-2-ink': pick('heat-2'),
  'heat-3-ink': pick('heat-3'),
  'heat-4-ink': pick('heat-4'),
  'heat-5-ink': pick('heat-5'),
  'heat-6-ink': pick('heat-6'),
  'heat-7-ink': pick('heat-7'),
  'identity-surface': { f: 'shift', base: 'background', absoluteChroma: true },
  // Chips take their hue from the name, so the ink has to hold at every hue, not just the stored one.
  'identity-ink': { f: 'ink', ground: 'identity-surface', tier: 'secondary', allHues: true },
  // Setup snippets render on bg-muted/50, so syntax ink is solved against that blend.
  'syntax-keyword': { f: 'hueText', hue: 18, tier: 'secondary' },
  'syntax-string': { f: 'hueText', hue: 160, tier: 'secondary' },
  'syntax-class': { f: 'hueText', hue: 255, tier: 'secondary' },
}

const ruleFor = (token: TokenName, polarity: Polarity, level: Contrast): Rule => {
  const def = RULES[token]
  if ('f' in def) return def
  if (level === 'high' && def.high) return def.high
  return def[polarity]
}

export const isRoot = (token: TokenName) => {
  const def = RULES[token]
  return 'f' in def && def.f === 'root'
}

const HIGH_TARGETS: Record<Tier, number> = { body: 13, secondary: 8, faint: 4.8, nonText: 3.3 }
// AA, and the 10% every standard floor sits below what the registry solves to.
const LINK_TARGET = 5
// 7:1, where the floors stop, with the same 10%.
const TEXT_CEILING = 7 / 0.9

// Ink on a filled control: Pug's own for the mode (white in high contrast) while it clears the fill's floor,
// else whichever of white and black reads better. Against one of those two every fill clears 4.5:1.
const WHITE_ON_FILL = { l: 1, c: 0 }
const BLACK_ON_FILL = { l: 0, c: 0 }
const FILL_FLOOR = { standard: 4.5, high: 7 }

export const IDENTITY_HUES = Array.from({ length: 12 }, (_, i) => i * 30)

/** Worst contrast across 12 hues, every 30°: chips swap in the name's hue at render. */
export const identityContrast = (ink: Oklch, surface: Oklch) =>
  Math.min(...IDENTITY_HUES.map(h => contrast({ ...ink, h }, { ...surface, h })))

export type Get = (token: TokenName) => Oklch

export const syntaxGround = (get: Get) => composite(get('muted'), get('background'), 0.5)

const groundOf = (rule: Rule, get: Get) => {
  if (rule.f === 'hueText') return syntaxGround(get)
  if (rule.f === 'ink' || rule.f === 'textFrom') return get(rule.ground)
  throw new Error(`no ground for ${rule.f}`)
}

// ── Parameters measured from Pug ────────────────────────────────────────────────────────────────

type Params = {
  l: number
  dl: number
  c: number
  h: number
  alpha: number
  target: number
  // Unset off a grey base or source: white has no chroma to scale, so the token keeps its own instead.
  chromaRatio?: number
  // Pug's hue offset from what the token is drawn from, which a tinted theme keeps.
  dh: number
}

const GREY = 0.002

const hueSource = (rule: Rule) => {
  if (rule.f === 'shift') return rule.base
  if (rule.f === 'ink' || rule.f === 'translucent') return rule.ground
  if (rule.f === 'textFrom') return rule.source
}

const inkGrounds = (rule: Extract<Rule, { f: 'ink' }>, get: Get) => [rule.ground, ...(rule.also ?? [])].map(get)

const measure = (token: TokenName, rule: Rule, polarity: Polarity) => {
  const pug = builtinRoots(polarity, 'standard')
  const pugGet: Get = t => pug[t]
  const self = pug[token]
  const params: Params = { l: self.l, dl: 0, c: self.c, h: self.h, alpha: self.alpha, target: 0, dh: 0 }
  const source = hueSource(rule)
  if (source && pug[source].c >= GREY) params.dh = self.h - pug[source].h
  if (rule.f === 'shift') {
    const base = pugGet(rule.base)
    params.dl = self.l - base.l
    params.target = contrast(self, base)
    if (base.c >= GREY) params.chromaRatio = self.c / base.c
  }
  if (rule.f === 'ink' && rule.allHues) params.target = identityContrast(self, groundOf(rule, pugGet))
  else if (rule.f === 'ink') params.target = Math.min(...inkGrounds(rule, pugGet).map(g => contrast(self, g)))
  else if (rule.f === 'textFrom' || rule.f === 'hueText') params.target = contrast(self, groundOf(rule, pugGet))
  if (rule.f === 'textFrom' && pug[rule.source].c >= GREY) params.chromaRatio = self.c / pug[rule.source].c
  return params
}

const PARAMS = Object.fromEntries(
  POLARITIES.map(polarity => [
    polarity,
    Object.fromEntries(TOKENS.map(token => [token, measure(token, ruleFor(token, polarity, 'standard'), polarity)])),
  ]),
) as Record<Polarity, Record<TokenName, Params>>

const highTarget = (tier: Tier, p: Params) => Math.max(HIGH_TARGETS[tier], p.target * 1.15)

const PUG_BODY = Object.fromEntries(
  POLARITIES.map(polarity => {
    const pug = builtinRoots(polarity, 'standard')
    return [polarity, contrast(pug.foreground, pug.background)]
  }),
) as Record<Polarity, number>

/** The contrast a token solved against the canvas has to reach in high contrast, or null for any other token. */
export const highInkTarget = (token: TokenName, polarity: Polarity) => {
  const rule = ruleFor(token, polarity, 'high')
  if ((rule.f !== 'ink' && rule.f !== 'textFrom') || rule.ground !== 'background') return null
  return highTarget(rule.tier, PARAMS[polarity][token])
}

// Whichever of two inks reads better on a ground, the first on a tie.
const higherContrast = (a: Oklch, b: Oklch, ground: Oklch) => (contrast(a, ground) >= contrast(b, ground) ? a : b)

// A grey ground has no hue to lend, so its inks keep Pug's (hue 0 would be a red cast). A tinted one
// lends its own, turned by Pug's offset.
const hueOf = (ground: Oklch, p: Params) => (ground.c < GREY ? p.h : normHue(ground.h + p.dh))

/** Evaluates one computed token. `get` returns tokens already resolved this pass. */
export const evaluate = (token: TokenName, polarity: Polarity, level: Contrast, get: Get): Oklch => {
  const rule = ruleFor(token, polarity, level)
  const p = PARAMS[polarity][token]
  const target = (tier: Tier) => (level === 'high' ? highTarget(tier, p) : p.target)
  switch (rule.f) {
    case 'root':
      throw new Error(`registry: ${token} is a root and has no formula`)
    case 'ref':
      return get(rule.of)
    case 'shift': {
      const base = get(rule.base)
      let c = p.c
      let h = p.h
      if (!rule.absoluteChroma) {
        c = p.chromaRatio === undefined ? Math.max(base.c, p.c) : base.c * p.chromaRatio
        h = hueOf(base, p)
      }
      if (p.dl === 0) return { l: base.l, c, h, alpha: 1 }
      // The step keeps Pug's contrast against its base, so a lighter dark canvas takes a smaller one.
      const step = (l: number) => contrast({ l, c, h, alpha: 1 }, base)
      let l = bisectLightness(base.l, p.dl > 0 ? 'dark' : 'light', p.target, step)
      if (rule.pugsDepth) l = p.dl > 0 ? Math.max(l, p.l) : Math.min(l, p.l)
      return { l, c, h, alpha: 1 }
    }
    case 'ink': {
      const grounds = inkGrounds(rule, get)
      const ground = grounds[0]
      let goal = target(rule.tier)
      if (rule.capToBody) goal = Math.min(goal, contrast(get('foreground'), get('background')))
      if (rule.allHues) {
        // Solved for the worst hue: chips swap in the name's hue at render.
        const worst = (l: number) => identityContrast({ l, c: p.c, h: 0, alpha: 1 }, ground)
        return { l: bisectLightness(ground.l, polarity, goal, worst), c: p.c, h: ground.h, alpha: 1 }
      }
      const h = hueOf(ground, p)
      const ls = grounds.map(g => g.l)
      const from = polarity === 'dark' ? Math.max(...ls) : Math.min(...ls)
      const worst = (l: number) => Math.min(...grounds.map(g => contrast({ l, c: p.c, h, alpha: 1 }, g)))
      return { l: bisectLightness(from, polarity, goal, worst), c: p.c, h, alpha: 1 }
    }
    case 'textFrom': {
      const source = get(rule.source)
      const ground = get(rule.ground)
      let goal = rule.keep && level === 'standard' ? LINK_TARGET : target(rule.tier)
      // Past the ceiling, contrast is taste. Where a paler canvas squeezes body text, coloured text gives that part up
      // in step, or it washes out to white.
      if (level === 'standard') {
        const squeezed = (goal * contrast(get('foreground'), ground)) / PUG_BODY[polarity]
        goal = Math.min(goal, Math.max(TEXT_CEILING, squeezed))
      }
      if (rule.keep && contrast(source, ground) >= goal) return { ...source, alpha: 1 }
      const c = p.chromaRatio === undefined ? Math.max(source.c, p.c) : source.c * p.chromaRatio
      return solveFitted(ground, polarity, goal, c, hueOf(source, p))
    }
    case 'hueText':
      return {
        l: solveLightness(syntaxGround(get), polarity, target(rule.tier), p.c, rule.hue),
        c: p.c,
        h: rule.hue,
        alpha: 1,
      }
    case 'onFill': {
      const fill = get(rule.fill)
      const at = (x: { l: number; c: number }) => ({ l: x.l, c: x.c, h: fill.h, alpha: 1 })
      const own = at(level === 'high' ? WHITE_ON_FILL : { l: p.l, c: p.c })
      if (contrast(own, fill) >= FILL_FLOOR[level]) return own
      return higherContrast(at(WHITE_ON_FILL), at(BLACK_ON_FILL), fill)
    }
    case 'translucent':
      return { l: p.l, c: p.c, h: hueOf(get(rule.ground), p), alpha: p.alpha }
    case 'pick':
      return higherContrast(get(rule.a), get(rule.b), get(rule.cell))
  }
}

// What one rule reads: a switch over every kind, so a new kind can't be added without saying.
const readsOf = (rule: Rule): TokenName[] => {
  switch (rule.f) {
    case 'root':
      return []
    case 'ref':
      return [rule.of]
    case 'shift':
      return [rule.base]
    case 'ink':
      return [rule.ground, ...(rule.also ?? []), ...(rule.capToBody ? (['foreground', 'background'] as const) : [])]
    case 'textFrom':
      return [rule.source, rule.ground, 'foreground']
    case 'hueText':
      return ['muted', 'background']
    case 'onFill':
      return [rule.fill]
    case 'translucent':
      return [rule.ground]
    case 'pick':
      return [rule.cell, rule.a, rule.b]
  }
}

/** Every token a rule reads, across both modes and both contrast levels, for the resolution order. */
export const dependenciesOf = (token: TokenName) => {
  const deps = new Set<TokenName>()
  for (const polarity of POLARITIES) {
    for (const level of ['standard', 'high'] as const) {
      for (const read of readsOf(ruleFor(token, polarity, level))) deps.add(read)
    }
  }
  return [...deps]
}
