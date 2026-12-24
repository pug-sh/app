import { contrast } from '../lib/color/contrast'
import { deltaE } from '../lib/color/cvd'
import { fromHex, hueGap, type Oklch, toHex } from '../lib/color/oklch'
import { type CompiledDataPalette, type SeriesColor, seriesColor, seriesInk } from './data-palette'
import { bisectLightness, fitted } from './solve'
import type { Polarity, TokenName } from './tokens'

// How a theme draws, beside its colours: the page's frame, its tiles, and how strong its charts are. Every setting is
// optional, and one left out draws as Pug does.

export const STYLE_CHOICES = {
  page: ['inset', 'full'],
  tiles: ['outline', 'card'],
  stats: ['plain', 'lines', 'filled'],
} as const
export const STYLE_RANGES = { line: [1.5, 4], area: [0.05, 0.6], bars: [0.1, 0.6] } as const

type Choices = { [K in keyof typeof STYLE_CHOICES]: (typeof STYLE_CHOICES)[K][number] }
type Amounts = Record<keyof typeof STYLE_RANGES, number>

/** What a theme file sets. Only what it states: a missing key and today's look are the same thing. */
export type StyleSpec = Partial<Choices & Amounts>

/** A stat tile's colours. The last two are set only where a theme fills its tiles. */
export type StatTile = {
  /** Its small chart's, and the big chart's while it's picked. */
  color: SeriesColor
  ground?: string
  picked?: { ground: string; ink: string }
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
}

/** How strong a ranked list's bars are unless a theme says. Grey text and links still read on these. */
export const TODAYS_BARS = 0.2

type Compiled = { tokens: Record<TokenName, Oklch>; data: CompiledDataPalette; polarity: Polarity }

const WHITE = { l: 1, c: 0, h: 0, alpha: 1 }
const BLACK = { l: 0, c: 0, h: 0, alpha: 1 }
const READS = 4.5
// A tile's label keeps this much of the contrast it has on a plain card, and clears READS once rounded to a hex.
const LABEL_KEEPS = 0.75
const LABEL_FLOOR = 4.6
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
  const label = tokens['muted-foreground']
  const target = Math.max(LABEL_FLOOR, contrast(label, tokens.card) * LABEL_KEEPS)
  const { c, h } = fromHex(color.line)
  // From the label's own lightness back toward the card's: the first to hold the label is the strongest that does.
  const l = bisectLightness(label.l, polarity === 'light' ? 'dark' : 'light', target, at =>
    contrast(label, fitted(at, c, h)),
  )
  const solid = fromHex(seriesInk(color))
  const dark = polarity === 'light' ? tokens.foreground : tokens.background
  const ink = [WHITE, dark].find(option => contrast(option, solid) >= READS) ?? BLACK
  return { color, ground: toHex(fitted(l, c, h)), picked: { ground: toHex(solid), ink: toHex(ink) } }
}

const statTiles = (stats: Choices['stats'], theme: Compiled): StatTile[] => {
  if (stats === 'plain') return []
  const colors = statColors(theme)
  return stats === 'filled' ? colors.map(color => filledTile(color, theme)) : colors.map(color => ({ color }))
}

export const compileStyle = (spec: StyleSpec | undefined, theme: Compiled): CompiledStyle => ({
  page: spec?.page ?? 'inset',
  tiles: spec?.tiles ?? 'outline',
  stats: statTiles(spec?.stats ?? 'plain', theme),
  line: spec?.line ?? null,
  area: spec?.area ?? null,
  bars: spec?.bars ?? TODAYS_BARS,
})

/** The colours of the stat tile at this place in its row, going round again past the last. None where they're plain. */
export const statTileAt = ({ stats }: CompiledStyle, index: number): StatTile | undefined => stats[index % stats.length]
