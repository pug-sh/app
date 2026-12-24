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
