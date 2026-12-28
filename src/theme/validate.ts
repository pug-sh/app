import { t } from '@lingui/core/macro'
import { composite, contrast } from '../lib/color/contrast'
import { worstDeltaE } from '../lib/color/cvd'
import { fromHex, type Oklch } from '../lib/color/oklch'
import { type CompiledDataPalette, EVENT_COLORS, groupOf, seriesInk } from './data-palette'
import { drawnFloor, FLOORS, type Floors, HIGH, heatFloor } from './floors'
import { error, type Issue, type RuleId, warning } from './format'
import { mapLand } from './map'
import { IDENTITY_HUES, identityContrast, syntaxGround } from './registry'
import { type CompiledStyle, TODAYS_BARS } from './style'
import type { Contrast, Polarity, TokenName, Vision } from './tokens'

// Validation rules V1 to V11, V14 and V15. V12 and V13 are raised while parsing, and so is V5 for a surface the file
// sets see-through; here V5 catches an input the registry derived from a see-through line. Standard
// floors are Pug's own measured ratio less 10%, pinned in floors.ts so retuning Pug forces a
// deliberate floor update: the floors test re-measures them. High-contrast floors are the spec's APCA
// Lc 90 / 75 / 60 in WCAG terms (12 / 7 / 4.5), with 7:1 text on fills and 3:1 for lines and data,
// and never below the standard floor, where that asks for more.

type Ground = TokenName | 'syntax'
type InkClass = 'body' | 'secondary' | 'faint'

export const V2_PAIRS: { ink: TokenName; grounds: Ground[]; cls: InkClass }[] = [
  { ink: 'foreground', grounds: ['background', 'card', 'popover'], cls: 'body' },
  { ink: 'card-foreground', grounds: ['card'], cls: 'body' },
  { ink: 'popover-foreground', grounds: ['popover'], cls: 'body' },
  { ink: 'sidebar-foreground', grounds: ['sidebar'], cls: 'body' },
  { ink: 'sidebar-accent-foreground', grounds: ['sidebar-accent'], cls: 'body' },
  { ink: 'muted-foreground', grounds: ['background', 'card', 'popover', 'muted'], cls: 'secondary' },
  { ink: 'secondary-foreground', grounds: ['secondary'], cls: 'secondary' },
  { ink: 'accent-foreground', grounds: ['accent'], cls: 'secondary' },
  { ink: 'link', grounds: ['background', 'card'], cls: 'secondary' },
  { ink: 'positive', grounds: ['background', 'card'], cls: 'secondary' },
  { ink: 'caution', grounds: ['background', 'card'], cls: 'secondary' },
  { ink: 'negative', grounds: ['background', 'card'], cls: 'secondary' },
  { ink: 'chart-label', grounds: ['chart-background'], cls: 'secondary' },
  { ink: 'chart-marker-foreground', grounds: ['chart-marker-background'], cls: 'secondary' },
  { ink: 'syntax-keyword', grounds: ['syntax'], cls: 'secondary' },
  { ink: 'syntax-string', grounds: ['syntax'], cls: 'secondary' },
  { ink: 'syntax-class', grounds: ['syntax'], cls: 'secondary' },
  { ink: 'faint', grounds: ['background', 'card', 'popover'], cls: 'faint' },
]

const FILL_STANDARD = 4.5
export const FILL_PAIRS: [TokenName, TokenName][] = [
  ['primary-foreground', 'primary'],
  ['destructive-foreground', 'destructive'],
  ['sidebar-primary-foreground', 'sidebar-primary'],
]
const BLACK = { l: 0, c: 0, h: 0, alpha: 1 }
// Apart under the worst of protan, deutan and tritan. Measured across the four-mode sweep: good vs bad holds 0.072,
// warning vs either 0.051 and failure vs success 0.143, so the solver meets this and it still means something. Pug's
// standard dark measures 0.005.
export const V14_APART = 0.05

// The coast on Live's map. Pug's own sits at 1.17:1 in dark.
const COAST = 1.1

export type Subject = {
  tokens: Record<TokenName, Oklch>
  data: CompiledDataPalette
  style: CompiledStyle
  polarity: Polarity
  contrast: Contrast
  vision?: Vision
}
type Measured = Omit<Subject, 'style'>

const groundValue = (s: Measured, ground: Ground) =>
  ground === 'syntax' ? syntaxGround(t => s.tokens[t]) : s.tokens[ground]

// Every colour an event's name can be written in, which is what it's drawn in too unless the theme has a brighter one
// for that. The default breakdown colours are left out: they are drawn exactly as the vendored charts ship them.
const dataColors = (data: CompiledDataPalette) => [
  ...Object.values(data.events).map(seriesInk),
  ...data.families.flatMap(f => f.palette.map(seriesInk)),
  ...data.fallback.map(seriesInk),
]

const minOf = (values: number[]) => Math.min(...values)

// Each ratio is measured one way, shared by the floor generator and the rules, so the two can't drift.
export const HEAT_STOPS = [1, 2, 3, 4, 5, 6, 7] as const
const heatRatio = (t: Record<TokenName, Oklch>, n: (typeof HEAT_STOPS)[number]) =>
  contrast(t[`heat-${n}-ink`], t[`heat-${n}`])
const dataRatio = (hex: string, canvas: Oklch) => contrast(fromHex(hex), canvas)
const avatarRatio = (hex: string) => contrast(BLACK, fromHex(hex))

// Pug's ratio less 10%, capped at 7:1: past AAA, more contrast is taste, not legibility, and a
// lighter canvas can't always reach what Pug's does.
const floor90 = (ratio: number) => Math.min(7, Math.floor(ratio * 0.9 * 100) / 100)

/** Measures every standard floor from a subject (Pug), what FLOORS was generated from. */
export const measureFloors = (s: Measured): Floors => {
  const v2: Record<string, number> = {}
  for (const pair of V2_PAIRS) {
    for (const ground of pair.grounds) {
      v2[`${pair.ink}@${ground}`] = floor90(contrast(s.tokens[pair.ink], groundValue(s, ground)))
    }
  }
  const surface = s.tokens['identity-surface']
  const identityInk = s.tokens['identity-ink']
  return {
    v2,
    data: floor90(minOf(dataColors(s.data).map(hex => dataRatio(hex, s.tokens.background)))),
    avatars: floor90(minOf(s.data.avatars.map(avatarRatio))),
    // Chips are aria-hidden initials: AA is the bar, even where Pug clears more.
    identity: Math.min(4.5, floor90(identityContrast(identityInk, surface))),
    heat: floor90(minOf(HEAT_STOPS.map(n => heatRatio(s.tokens, n)))),
  }
}

export const validateTheme = (s: Subject): Issue[] => {
  const issues: Issue[] = []
  const high = s.contrast === 'high'
  const floors = FLOORS[s.polarity]
  const { tokens } = s
  const warn = (rule: RuleId, path: string, message: string) => issues.push(warning(rule, path, message))
  const ratio = (r: number) => `${r.toFixed(2)}:1`
  const tooFaint = (ink: string, ground: string, measured: number, floor: number) => {
    const [has, needs] = [ratio(measured), ratio(floor)]
    return t`${ink} on ${ground} is ${has}; needs ${needs}`
  }
  const tooLow = (name: string, measured: number, floor: number) => {
    const [has, needs] = [ratio(measured), ratio(floor)]
    return t`${name} is ${has}; needs ${needs}`
  }

  // V1: the variant's mode has to agree with its canvas, or every dark: style is wrong.
  const bgL = tokens.background.l
  if (s.polarity === 'dark' ? bgL >= 0.5 : bgL <= 0.5) {
    const message =
      s.polarity === 'dark' ? t`A dark variant needs a dark background` : t`A light variant needs a light background`
    issues.push(error('V1', 'background', message))
  }

  // V2: ink on every ground it renders on.
  for (const pair of V2_PAIRS) {
    // Faint is decorative at standard contrast: FLOORS measures it, but only high contrast holds it.
    if (pair.cls === 'faint' && !high) continue
    for (const ground of pair.grounds) {
      const measured = contrast(tokens[pair.ink], groundValue(s, ground))
      const floor = high ? HIGH[pair.cls] : floors.v2[`${pair.ink}@${ground}`]
      if (measured < floor) warn('V2', pair.ink, tooFaint(pair.ink, ground, measured, floor))
    }
  }

  // V3: text on filled controls.
  for (const [inkName, fill] of FILL_PAIRS) {
    const measured = contrast(tokens[inkName], tokens[fill])
    const floor = high ? HIGH.fill : FILL_STANDARD
    if (measured < floor) warn('V3', inkName, tooFaint(inkName, fill, measured, floor))
  }

  // V4: the surface ladder.
  const below = (a: TokenName, b: TokenName, orEqual = false) => {
    const ok = orEqual ? tokens[a].l <= tokens[b].l + 1e-9 : tokens[a].l < tokens[b].l
    if (!ok) warn('V4', a, orEqual ? t`${a} must sit at or below ${b}` : t`${a} must sit below ${b}`)
  }
  if (s.polarity === 'dark') {
    below('sidebar', 'background')
    below('background', 'card', true)
    below('card', 'popover')
    below('popover', 'accent')
    below('sidebar-accent', 'card')
  } else {
    for (const chip of ['secondary', 'muted', 'accent'] as const) {
      below(chip, 'background')
      below(chip, 'card')
    }
    below('card', 'popover', true)
    below('sidebar', 'background')
  }
  const coast = contrast(tokens['map-sea'], mapLand(tokens, s.polarity))
  if (coast < COAST) {
    const [has, needs] = [ratio(coast), ratio(COAST)]
    warn('V4', 'map-sea', t`map-sea is ${has} against the map’s land; needs ${needs}`)
  }

  // V5: form controls use dark:bg-input/30, and /NN multiplies alpha away.
  if (tokens.input.alpha < 0.999) warn('V5', 'input', t`input must be opaque`)

  // V6: chip ink never louder than body ink.
  const body = contrast(tokens.foreground, tokens.background)
  for (const [inkName, surface] of [
    ['secondary-foreground', 'secondary'],
    ['accent-foreground', 'accent'],
  ] as const) {
    if (contrast(tokens[inkName], tokens[surface]) > body + 1e-9) {
      warn('V6', inkName, t`${inkName} must not have more contrast than foreground on background`)
    }
  }

  // V7: every fitted data colour reads against the canvas.
  const dataFloor = high ? Math.max(HIGH.data, floors.data) : floors.data
  for (const hex of new Set(dataColors(s.data))) {
    const measured = dataRatio(hex, tokens.background)
    if (measured < dataFloor) {
      const [has, needs] = [ratio(measured), ratio(dataFloor)]
      warn('V7', 'data', t`data colour ${hex} is ${has} on the canvas; needs ${needs}`)
    }
  }
  // And a chart can be seen wherever it sits: the brighter colours on the page, and every colour on a card. The engine
  // holds the events to this itself. A theme with no list of its own is measured by the fitted one, as above.
  const seenFrom = drawnFloor(s.contrast)
  const tile = s.style.tiles === 'card' ? 'card' : 'background'
  for (const { line, ink } of s.data.fallback) {
    for (const ground of new Set(['background', tile] as const)) {
      if (!ink && ground === 'background') continue
      const measured = dataRatio(line, tokens[ground])
      const path = ink ? 'data.bright' : 'style.tiles'
      if (measured < seenFrom) {
        const [has, needs] = [ratio(measured), ratio(seenFrom)]
        warn('V7', path, t`chart colour ${line} is ${has} on ${ground}; needs ${needs}`)
      }
    }
  }

  // V8: avatar discs carry DiceBear's black line art.
  for (const hex of s.data.avatars) {
    const measured = avatarRatio(hex)
    if (measured < floors.avatars) {
      const has = ratio(measured)
      warn('V8', 'data.avatars', t`avatar ${hex} is ${has} under black line art`)
    }
  }

  // V9: name chips, sampled at 12 hues, every 30°: a name can hash to any degree in between.
  const identityFloor = high ? Math.max(HIGH.identity, floors.identity) : floors.identity
  for (const h of IDENTITY_HUES) {
    const measured = contrast({ ...tokens['identity-ink'], h }, { ...tokens['identity-surface'], h })
    if (measured < identityFloor) {
      const [has, needs] = [ratio(measured), ratio(identityFloor)]
      warn('V9', 'identity-ink', t`identity-ink at hue ${h} is ${has}; needs ${needs}`)
      break
    }
  }

  // V10: heatmap cell text.
  const heatLevel = heatFloor(s.polarity, s.contrast)
  for (const n of HEAT_STOPS) {
    const measured = heatRatio(tokens, n)
    if (measured < heatLevel) warn('V10', `heat-${n}-ink`, tooLow(`heat-${n}-ink`, measured, heatLevel))
  }

  // V11: in high contrast, lines must be visible as non-text.
  if (high) {
    for (const line of ['border', 'input', 'sidebar-border'] as const) {
      const measured = contrast(composite(tokens[line], tokens.background), tokens.background)
      if (measured < HIGH.nonText) warn('V11', line, tooLow(line, measured, HIGH.nonText))
    }
  }

  // V15: the text on a ranked list's bars, all of it body ink once they are stronger than today's.
  if (s.style.bars > TODAYS_BARS) {
    const floor = high ? HIGH.secondary : FILL_STANDARD
    const onBar = (hex: string) => contrast(tokens.foreground, composite(fromHex(hex), tokens[tile], s.style.bars))
    const worst = s.data.categorical.map(c => c.line).reduce((a, b) => (onBar(b) < onBar(a) ? b : a))
    if (onBar(worst) < floor) {
      const [has, needs] = [ratio(onBar(worst)), ratio(floor)]
      warn('V15', 'style.bars', t`foreground on a bar of ${worst} is ${has}; needs ${needs}`)
    }
  }

  // V14: in colourblind-safe, good, warning and bad text, and failure and success events, have to stay apart.
  if (s.vision === 'colourblind') {
    if (worstDeltaE(tokens.positive, tokens.negative) < V14_APART) {
      warn('V14', 'positive', t`positive and negative are too close under a colour deficiency`)
    }
    if (
      Math.min(worstDeltaE(tokens.caution, tokens.positive), worstDeltaE(tokens.caution, tokens.negative)) < V14_APART
    ) {
      warn('V14', 'caution', t`caution is too close to positive or negative under a colour deficiency`)
    }
    const outcome = (group: 'failure' | 'success') =>
      Object.entries(s.data.events)
        .filter(([event]) => Object.hasOwn(EVENT_COLORS, event) && groupOf(event) === group)
        .map(([, color]) => fromHex(color.line))
    const failures = outcome('failure')
    if (outcome('success').some(a => failures.some(b => worstDeltaE(a, b) < V14_APART))) {
      warn('V14', 'data', t`failure and success events are too close under a colour deficiency`)
    }
  }
  return issues
}
