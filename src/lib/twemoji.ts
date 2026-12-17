const TWEMOJI_BASE = '/twemoji/'

// Written as escapes so the file stays ASCII: chart increasing, bar chart, chart decreasing, NEW button, direct hit,
// high voltage, rocket, sparkles, fire, light bulb.
export const TILE_ICON_EMOJIS = [
  '\u{1f4c8}',
  '\u{1f4ca}',
  '\u{1f4c9}',
  '\u{1f195}',
  '\u{1f3af}',
  '\u{26a1}',
  '\u{1f680}',
  '\u{2728}',
  '\u{1f525}',
  '\u{1f4a1}',
] as const

export type TileEmoji = (typeof TILE_ICON_EMOJIS)[number]

const BUNDLED_TWEMOJI = new Set<string>(TILE_ICON_EMOJIS)

export const usesTwemoji = (emoji: string): emoji is TileEmoji => BUNDLED_TWEMOJI.has(emoji)

const ZERO_WIDTH_JOINER = 0x200d
const VARIATION_SELECTOR_16 = 0xfe0f

// The name Twemoji gives an emoji's file: its code points in lowercase hex, joined by '-', without U+FE0F unless the
// emoji holds a zero-width joiner. Twemoji's own parser names files so, which lets a red heart typed with or without
// U+FE0F find the same file.
export const twemojiStem = (emoji: string) => {
  const codePoints = Array.from(emoji, char => char.codePointAt(0) ?? 0)
  const kept = codePoints.includes(ZERO_WIDTH_JOINER)
    ? codePoints
    : codePoints.filter(codePoint => codePoint !== VARIATION_SELECTOR_16)
  return kept.map(codePoint => codePoint.toString(16)).join('-')
}

const isRegionalIndicator = (hex: string) => {
  const codePoint = Number.parseInt(hex, 16)
  return codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff
}

// A pair of regional indicators: a country's flag, or one like the EU's. Other flags, such as the pirate flag or
// England's, are ordinary emoji.
const isCountryFlagStem = (stem: string) => {
  const parts = stem.split('-')
  return parts.length === 2 && parts.every(isRegionalIndicator)
}

// Where an emoji's file sits under public/twemoji/: country flags have a folder of their own.
export const twemojiPath = (stem: string) => (isCountryFlagStem(stem) ? `flags/${stem}.svg` : `${stem}.svg`)

export const twemojiSrc = (emoji: string) => `${TWEMOJI_BASE}${twemojiPath(twemojiStem(emoji))}`

export const isCountryCode = (value: string | undefined): value is string => !!value && /^[A-Za-z]{2}$/.test(value)

export const countryCodeToFlag = (iso: string) =>
  String.fromCodePoint(...[...iso.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65))

export const twemojiFlagSrc = (iso: string) => twemojiSrc(countryCodeToFlag(iso))
