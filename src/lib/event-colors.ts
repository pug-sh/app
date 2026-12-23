import { resolveKind } from '@/lib/event-aliases'
import { BUILTINS } from '@/theme/builtin'
import { compileOnce } from '@/theme/compile'
import { ANCHORS, type CompiledDataPalette, type SeriesColor } from '@/theme/data-palette'
import type { Contrast, GroupName, Polarity } from '@/theme/tokens'

// The lookup over whichever palette the active theme compiled. The tables themselves live in
// theme/data-palette.ts. These are JS inline styles and SVG fills, not CSS variables, so App pushes
// the active theme's palette in during render (setSeriesPalette); consumers that memoize a derived
// palette key their memo on themeRevisionAtom, because this module mutation can't invalidate a useMemo.

export type { SeriesColor } from '@/theme/data-palette'

/** Pug's own data palette, whatever theme is active, for surfaces that stay Pug, like the sign-in pages. */
export const pugDataPalette = (polarity: Polarity, contrast: Contrast = 'standard') => {
  const access = { contrast, vision: 'standard' } as const
  return compileOnce({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity, access }).data
}

/** A series colour as text. */
export const seriesInk = (color: SeriesColor) => color.ink ?? color.dot

let palette = pugDataPalette(
  typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light',
)

export const setSeriesPalette = (next: CompiledDataPalette) => {
  palette = next
}

// Deterministic 32-bit string hash: depends only on the name, so the chosen color is identical for
// every user, session, and view.
const hashString = (s: string): number => {
  let h = 0
  for (const ch of s) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0
  return Math.abs(h)
}

const GENERIC_LABEL_RE = /^(step|cohort|series)\s+\d+$/i

// Distinct color by position, for breakdown splits (OS, traffic source and so on). Their values carry no
// semantic identity and must stay separable within one chart, so index assignment beats hashing.
export const indexedColorIn = (source: CompiledDataPalette, index: number): SeriesColor =>
  source.categorical[index % source.categorical.length]

/** A series name's colour in an explicit palette. getSeriesColor is this over the active theme's. */
export const seriesColorIn = (source: CompiledDataPalette, seriesName: string, fallbackIndex = 0): SeriesColor => {
  if (!seriesName || GENERIC_LABEL_RE.test(seriesName)) return indexedColorIn(source, fallbackIndex)

  const canonical = resolveKind(seriesName)
  if (!canonical) return indexedColorIn(source, fallbackIndex)

  if (Object.hasOwn(source.events, canonical)) return source.events[canonical]

  // Unmapped (custom) event: deterministic by name, identical for every user and view. Borrow the
  // matching family's hue; otherwise hash into the fallback palette.
  const family = source.families.find(f => f.prefixes.some(p => canonical.startsWith(p)))
  if (family) return family.palette[hashString(canonical) % family.palette.length]
  return source.fallback[hashString(canonical) % source.fallback.length]
}

export const getSeriesColor = (seriesName: string, fallbackIndex = 0) =>
  seriesColorIn(palette, seriesName, fallbackIndex)

export const getIndexedColor = (index: number) => indexedColorIn(palette, index)

/** A palette group's own colour, for what isn't an event: the one a theme sets for the group, or Pug's. */
export const getGroupColor = (group: GroupName) => palette.events[ANCHORS[group]].dot

// The trends $others series folds every value past the breakdown limit, so it takes no palette slot and recedes in
// a wash of the faint tier: any solid grey outweighs the breakdown colours in a stack, and reads as a category.
const OTHERS_WASH = 'color-mix(in oklab, var(--faint) 60%, var(--background))'
export const OTHERS_SERIES_COLOR: SeriesColor = {
  line: OTHERS_WASH,
  fill: 'color-mix(in srgb, var(--faint) 10%, transparent)',
  dot: OTHERS_WASH,
  ink: 'var(--faint)',
}

const HEX6 = /^#[0-9a-f]{6}$/i

// At 60% alpha, for what is drawn behind the rest. Alpha rather than a lighter hex so it recedes on
// either canvas; a color that isn't a plain hex passes through.
export const fadedColor = (color: string) => (HEX6.test(color) ? `${color}99` : color)

// Line and dot alone, for a reference series drawn against a live one.
export const fadedSeriesColor = (sc: SeriesColor): SeriesColor => ({
  ...sc,
  line: fadedColor(sc.line),
  dot: fadedColor(sc.dot),
})
