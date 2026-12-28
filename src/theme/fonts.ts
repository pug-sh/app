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
export const TITLE_WEIGHTS = [200, 300, 400, 500, 600, 700] as const
/** The open page's name is 100 bolder than the rest, and 700 is the boldest every font has. */
export const NAV_WEIGHTS = [300, 400, 500, 600] as const

export type TextFont = keyof typeof TEXT_FONTS
export type CodeFont = keyof typeof CODE_FONTS
type TitleWeight = (typeof TITLE_WEIGHTS)[number]

// The fonts that stop short of the lightest title. fonts.test.ts holds this to their packages' own files.
const LIGHTEST: Partial<Record<TextFont, TitleWeight>> = { figtree: 300, rubik: 300, 'space-grotesk': 300 }

/** The lightest a title in this font can be. */
export const lightestTitle = (font: TextFont): TitleWeight => LIGHTEST[font] ?? TITLE_WEIGHTS[0]

/**
 * What everything is drawn in. Titles take in the big figures: a stat or KPI tile's, a pie's total. The nav is the names
 * of the pages in the sidebar.
 */
export type ThemeFonts = {
  text: TextFont
  title: TextFont
  titleWeight: TitleWeight
  nav: TextFont
  navWeight: (typeof NAV_WEIGHTS)[number]
  code: CodeFont
}

/** What a theme file names. Only what it states: a missing key and Pug's font are the same thing. */
export type FontSpec = Partial<ThemeFonts>

export const PUG_FONTS: ThemeFonts = {
  text: 'inter',
  title: 'inter',
  titleWeight: 400,
  nav: 'inter',
  navWeight: 400,
  code: 'geist-mono',
}

const noLighter = <Weight extends number>(weight: Weight, least: Weight) => (weight < least ? least : weight)

/**
 * What a theme that names `spec` is drawn in. A title set lighter than its font goes takes that font's lightest, which
 * is what a browser would draw anyway, so that <html> names the weight on screen. High contrast sets no title or page
 * name lighter than Pug's.
 */
export const compileFonts = (spec: FontSpec = {}, contrast: Contrast = 'standard'): ThemeFonts => {
  const text = spec.text ?? PUG_FONTS.text
  const named = { ...PUG_FONTS, title: text, nav: text, ...spec }
  const fonts = { ...named, titleWeight: noLighter(named.titleWeight, lightestTitle(named.title)) }
  if (contrast !== 'high') return fonts
  return {
    ...fonts,
    titleWeight: noLighter(fonts.titleWeight, PUG_FONTS.titleWeight),
    navWeight: noLighter(fonts.navWeight, PUG_FONTS.navWeight),
  }
}

/** Every one as an attribute, which the stylesheet turns into fonts for whatever is inside (css.ts). */
export const fontAttributes = (fonts: ThemeFonts) => ({
  'data-text-font': fonts.text as string,
  'data-title-font': fonts.title as string,
  'data-title-weight': String(fonts.titleWeight),
  'data-nav-font': fonts.nav as string,
  'data-nav-weight': String(fonts.navWeight),
  'data-code-font': fonts.code as string,
})
export type FontAttribute = keyof ReturnType<typeof fontAttributes>
export const FONT_ATTRIBUTES = Object.keys(fontAttributes(PUG_FONTS)) as FontAttribute[]

/** The ones the page needs. Without any, the stylesheet draws Pug's own fonts, and the nav in whatever the text is. */
export const fontMarks = (fonts: ThemeFonts) => {
  const marks: Partial<Record<FontAttribute, string>> = {}
  const [named, unmarked] = [fontAttributes(fonts), fontAttributes({ ...PUG_FONTS, nav: fonts.text })]
  for (const name of FONT_ATTRIBUTES) if (named[name] !== unmarked[name]) marks[name] = named[name]
  return marks
}
