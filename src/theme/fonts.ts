// oxlint-disable lingui/no-unlocalized-strings -- the names of fonts
import type { Contrast } from './tokens'

// The fonts a theme can name, each by its Fontsource package and with the family that package declares. They ship with
// Pug, so naming one sends nobody's browser anywhere. The layout is drawn to Inter's widths, and a font that runs wider
// would push figures out of their tiles and chart labels into each other, so fonts.test.ts measures every one.
export const TEXT_FONTS = {
  inter: 'Inter Variable',
  figtree: 'Figtree Variable',
  manrope: 'Manrope Variable',
  rubik: 'Rubik Variable',
  'space-grotesk': 'Space Grotesk Variable',
  'bricolage-grotesque': 'Bricolage Grotesque Variable',
  'source-serif-4': 'Source Serif 4 Variable',
} as const
export const CODE_FONTS = { 'geist-mono': 'Geist Mono Variable', 'jetbrains-mono': 'JetBrains Mono Variable' } as const
export const TITLE_WEIGHTS = [300, 400, 500, 600, 700] as const

export type TextFont = keyof typeof TEXT_FONTS
export type CodeFont = keyof typeof CODE_FONTS

/** What everything is drawn in. Titles take in the big figures: a stat or KPI tile's, a pie's total. */
export type ThemeFonts = {
  text: TextFont
  title: TextFont
  titleWeight: (typeof TITLE_WEIGHTS)[number]
  code: CodeFont
}

/** What a theme file names. Only what it states: a missing key and Pug's font are the same thing. */
export type FontSpec = Partial<ThemeFonts>

export const PUG_FONTS: ThemeFonts = { text: 'inter', title: 'inter', titleWeight: 400, code: 'geist-mono' }

/** What a theme that names `spec` is drawn in. High contrast sets no title lighter than Pug's. */
export const compileFonts = (spec: FontSpec = {}, contrast: Contrast = 'standard'): ThemeFonts => {
  const fonts = { ...PUG_FONTS, title: spec.text ?? PUG_FONTS.text, ...spec }
  const tooLight = contrast === 'high' && fonts.titleWeight < PUG_FONTS.titleWeight
  return tooLight ? { ...fonts, titleWeight: PUG_FONTS.titleWeight } : fonts
}

/** All four as attributes, which the stylesheet turns into fonts for whatever is inside (css.ts). */
export const fontAttributes = (fonts: ThemeFonts) => ({
  'data-text-font': fonts.text as string,
  'data-title-font': fonts.title as string,
  'data-title-weight': String(fonts.titleWeight),
  'data-code-font': fonts.code as string,
})
export type FontAttribute = keyof ReturnType<typeof fontAttributes>
export const FONT_ATTRIBUTES = Object.keys(fontAttributes(PUG_FONTS)) as FontAttribute[]

/** The ones the page needs: Pug's own fonts are what the stylesheet draws without any. */
export const fontMarks = (fonts: ThemeFonts) => {
  const marks: Partial<Record<FontAttribute, string>> = {}
  const [named, pugs] = [fontAttributes(fonts), fontAttributes(PUG_FONTS)]
  for (const name of FONT_ATTRIBUTES) if (named[name] !== pugs[name]) marks[name] = named[name]
  return marks
}
