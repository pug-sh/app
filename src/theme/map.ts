import { hueGap, type Oklch } from '../lib/color/oklch'
import { fitted, solveLightness } from './solve'
import type { Polarity, TokenName } from './tokens'

// What Live's map takes from a theme beside its sea, which is a token of its own (`map-sea`). The theme checker needs
// the land too, to say when a sea can't be told from it.

type Tokens = Record<TokenName, Oklch>

const GREY = 0.002
const PUG_HUE = 286

/** The hue of everything on the map that has none of its own. A grey page has none to lend: its 0 would be a red cast. */
export const mapHue = ({ background }: Tokens) => (background.c < GREY ? PUG_HUE : background.h)

/**
 * The sea of a light theme that sets none, on Pug's white card. Pug's own is protomaps' turquoise, which shouts beside
 * any other theme's colours, so it isn't what theirs is measured from.
 */
export const SOFT_SEA = {
  standard: { l: 0.94, c: 0.03, h: 235, alpha: 1 },
  high: { l: 0.89, c: 0.045, h: 235, alpha: 1 },
}

const BLUE = 225
const BLUE_ARC = 45
const BLUE_CHROMA = 0.01

/** Land is drawn faintly green beside a blue sea. Beside a pink one, or a grey one, green looks like a mistake. */
export const isBlueSea = (sea: Oklch) => sea.c > BLUE_CHROMA && hueGap(sea.h, BLUE) <= BLUE_ARC

// How far dark's land is lifted off the card, as contrast. Shadows don't show there, so a map level with the page
// reads as a hole in it.
const DARK_LIFT = 1.24
const DARK_CHROMA = 0.008

export const mapLand = (tokens: Tokens, polarity: Polarity) => {
  const { card } = tokens
  if (polarity === 'light') return card
  const h = mapHue(tokens)
  const c = isBlueSea(tokens['map-sea']) ? DARK_CHROMA : Math.max(DARK_CHROMA, card.c)
  return fitted(solveLightness(card, 'dark', DARK_LIFT, c, h), c, h)
}
