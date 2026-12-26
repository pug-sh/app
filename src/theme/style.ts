import { contrast } from '../lib/color/contrast'
import { deltaE } from '../lib/color/cvd'
import { fromHex, hueGap, type Oklch, toHex } from '../lib/color/oklch'
import { type CompiledDataPalette, type SeriesColor, seriesColor, seriesInk } from './data-palette'
import { solveFitted } from './solve'
import type { Polarity, TokenName } from './tokens'

// How a theme draws, beside its colours: the page's frame, its tiles, and how strong its charts are. Every setting is
// optional, and one left out draws as Pug does.

// The first of each is what one left out draws as.
export const STYLE_CHOICES = {
  page: ['full', 'inset'],
  tiles: ['outline', 'card'],
  stats: ['plain', 'lines', 'filled'],
} as const
export const STYLE_RANGES = { line: [0.5, 4], area: [0.05, 0.6], bars: [0.1, 0.6], icons: [1, 2] } as const

// A card's edge is only the step from its page, and high contrast's page and card are both white, so its tiles keep
// their outline. The rest is strength, which a mode of its own colours sets for itself, and thin icons, which whoever
// picks high contrast needs to see.
const HIGH_CONTRAST_KEEPS: readonly string[] = ['page', 'line']
export const keptInHighContrast = (setting: string) => HIGH_CONTRAST_KEEPS.includes(setting)

type Choices = { [K in keyof typeof STYLE_CHOICES]: (typeof STYLE_CHOICES)[K][number] }
type Amounts = Record<keyof typeof STYLE_RANGES, number>

/** What a theme file sets. Only what it states: a missing key and today's look are the same thing. */
export type StyleSpec = Partial<Choices & Amounts>

export type StatTile = {
  /** Its small chart's, and the big chart's while it's picked. */
  color: SeriesColor
  /** Its ground and its label's ink, and the solid pair it takes once picked. Only where a theme fills its tiles. */
  fill?: { ground: string; label: string; picked: { ground: string; ink: string } }
}

export type CompiledStyle = {
  page: Choices['page']
  tiles: Choices['tiles']
  /** One per chart colour that suits a tile, in order. Empty where stat tiles are plain. */
  stats: StatTile[]
  /** Null for each chart's own. */
  line: number | null
  area: number | null
  bars: number
  /** How thick an icon's strokes are, in the icons' own unit, of which an icon is 24 wide. */
  icons: number
}

/** How strong a ranked list's bars are unless a theme says. Grey text and links still read on these. */
export const TODAYS_BARS = 0.2

/** How thick an area chart's line is unless a theme says, which every thinner line is a share of. */
export const TODAYS_LINE = 2

/** How thick an icon's strokes are unless a theme says, which is as the icons come. */
export const TODAYS_ICONS = 2

/**
 * How wide the strip of a dashboard tile's own colour is, in px. It thins with a line under 1.5px, or it would be the
 * heaviest thing on a page of hairlines.
 */
export const stripWidth = (line: number | null) => Math.min(3, Math.max(1, 4 * (line ?? TODAYS_LINE) - 3))

type Compiled = { tokens: Record<TokenName, Oklch>; data: CompiledDataPalette; polarity: Polarity }

const READS = 4.5
// A little over, so that rounding to a hex can't drop it back under.
const LABEL_FLOOR = 4.6
// How far a filled tile sits from a plain card, as contrast: plainly a colour, and body ink at its floor on the card
// still clears READS on it.
const FILL = 4 / 3
// A stat tile in the colour of bad news reads as bad news. Below this chroma it's a grey, whatever its hue.
const RED_ARC = 15
const RED_CHROMA = 0.08

// Compared by their text shades, which is what chart-1 is a shade of. The brighter ones sit further off.
const statColors = ({ tokens, data }: Compiled) => {
  const first = tokens['chart-1']
  const shades = data.categorical.map(color => fromHex(seriesInk(color)))
  const gaps = shades.map(shade => deltaE(shade, first))
  const twin = gaps.indexOf(Math.min(...gaps))
  const isRed = ({ c, h }: Oklch) => c > RED_CHROMA && hueGap(h, tokens.negative.h) < RED_ARC
  const rest = data.categorical.filter((_, i) => i !== twin && !isRed(shades[i]))
  return [seriesColor(toHex(first)), ...rest]
}

const filledTile = (color: SeriesColor, { tokens, polarity }: Compiled): StatTile => {
  const { c, h } = fromHex(color.line)
  const ground = solveFitted(tokens.card, polarity, FILL, c, h)
  const grey = tokens['muted-foreground']
  const label =
    contrast(grey, ground) >= LABEL_FLOOR ? grey : solveFitted(ground, polarity, LABEL_FLOOR, grey.c, grey.h)
  const solid = seriesInk(color)
  const dark = toHex(polarity === 'light' ? tokens.foreground : tokens.background)
  const ink = ['#ffffff', dark].find(hex => contrast(fromHex(hex), fromHex(solid)) >= READS) ?? '#000000'
  return { color, fill: { ground: toHex(ground), label: toHex(label), picked: { ground: solid, ink } } }
}

const statTiles = (stats: Choices['stats'], theme: Compiled): StatTile[] => {
  if (stats === 'plain') return []
  const colors = statColors(theme)
  return stats === 'filled' ? colors.map(color => filledTile(color, theme)) : colors.map(color => ({ color }))
}

export const compileStyle = (spec: StyleSpec | undefined, theme: Compiled): CompiledStyle => ({
  page: spec?.page ?? STYLE_CHOICES.page[0],
  tiles: spec?.tiles ?? STYLE_CHOICES.tiles[0],
  stats: statTiles(spec?.stats ?? STYLE_CHOICES.stats[0], theme),
  line: spec?.line ?? null,
  area: spec?.area ?? null,
  bars: spec?.bars ?? TODAYS_BARS,
  icons: spec?.icons ?? TODAYS_ICONS,
})

/**
 * A style as a screen draws it. A line under 1px is at least one of the screen's own pixels wide: a coarser screen can't
 * draw it thinner, only fainter, and a chart's colour is checked at full strength. Zoomed out, that pixel is wider than
 * 1px, and no thin line is drawn past that.
 */
export const onScreen = (style: CompiledStyle, pixelRatio: number): CompiledStyle => {
  if (style.line === null || style.line >= 1) return style
  const pixel = pixelRatio > 1 ? 1 / pixelRatio : 1
  return pixel > style.line ? { ...style, line: pixel } : style
}

/** The colours of the stat tile at this place in its row, going round again past the last. None where they're plain. */
export const statTileAt = ({ stats }: CompiledStyle, index: number): StatTile | undefined => stats[index % stats.length]
