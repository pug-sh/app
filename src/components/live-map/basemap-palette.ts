import { namedTheme, type Theme } from 'protomaps-themes-base'

import { contrast } from '@/lib/color/contrast'
import { type Oklch, toHex } from '@/lib/color/oklch'
import { formatColor, parseColor } from '@/lib/color/parse'
import { cssColorToRgb } from '@/lib/maplibre'
import { isBlueSea, mapHue, mapLand } from '@/theme/map'
import { HIGH_TARGETS } from '@/theme/registry'
import { fitted, solveLightness } from '@/theme/solve'
import type { Polarity, TokenName } from '@/theme/tokens'

// Every colour on Live's map, in place of protomaps' own unless a light theme picked protomaps' sea (PROTOMAPS_SEA).
// They're authored once, for Pug's dark card before the 2026-11-04 retune, and drawn on any theme: each keeps its
// contrast against the land (a name on the water, against the sea), going up from a dark land and down from a light one.
// The greys, at hue 265 here, take the page's hue. Vegetation keeps its own beside a blue sea, at low chroma so it
// doesn't compete with the visitor markers.

// In oklch, to match the Pug preset (theme/presets/pug.ts); resolved to rgb below since MapLibre parses neither oklch
// nor var().
export const BASEMAP = {
  background: 'oklch(0.235 0.018 235)',
  earth: 'oklch(0.285 0.008 265)',
  water: 'oklch(0.235 0.018 235)',

  glacier: 'oklch(0.302 0.006 265)',
  sand: 'oklch(0.290 0.010 95)',
  beach: 'oklch(0.290 0.011 95)',
  park_a: 'oklch(0.293 0.016 150)',
  park_b: 'oklch(0.300 0.022 152)',
  wood_a: 'oklch(0.295 0.018 152)',
  wood_b: 'oklch(0.302 0.024 152)',
  scrub_a: 'oklch(0.293 0.013 145)',
  scrub_b: 'oklch(0.298 0.017 145)',
  zoo: 'oklch(0.294 0.014 150)',
  military: 'oklch(0.294 0.008 265)',
  hospital: 'oklch(0.294 0.007 25)',
  industrial: 'oklch(0.297 0.007 60)',
  school: 'oklch(0.294 0.008 60)',
  pedestrian: 'oklch(0.294 0.008 265)',
  aerodrome: 'oklch(0.297 0.008 265)',
  runway: 'oklch(0.320 0.008 265)',
  pier: 'oklch(0.294 0.009 265)',
  buildings: 'oklch(0.315 0.009 265)',
  landcover: {
    grassland: 'oklch(0.293 0.015 148)',
    barren: 'oklch(0.291 0.010 92)',
    urban_area: 'oklch(0.305 0.009 265)',
    farmland: 'oklch(0.294 0.014 140)',
    glacier: 'oklch(0.302 0.006 265)',
    scrub: 'oklch(0.292 0.011 120)',
    forest: 'oklch(0.298 0.021 155)',
  },

  // Roads keep the cartographic figure/ground (lighter fill, darker casing) at low contrast.
  other: 'oklch(0.328 0.009 265)',
  minor_service: 'oklch(0.325 0.009 265)',
  minor_a: 'oklch(0.331 0.009 265)',
  minor_b: 'oklch(0.338 0.009 265)',
  link: 'oklch(0.348 0.009 265)',
  major: 'oklch(0.358 0.010 265)',
  highway: 'oklch(0.371 0.010 265)',
  minor_service_casing: 'oklch(0.266 0.008 265)',
  minor_casing: 'oklch(0.266 0.008 265)',
  link_casing: 'oklch(0.266 0.008 265)',
  major_casing_early: 'oklch(0.263 0.008 265)',
  major_casing_late: 'oklch(0.263 0.008 265)',
  highway_casing_early: 'oklch(0.260 0.008 265)',
  highway_casing_late: 'oklch(0.260 0.008 265)',
  railway: 'oklch(0.352 0.009 265)',
  boundaries: 'oklch(0.430 0.013 265)',

  tunnel_other_casing: 'oklch(0.268 0.008 265)',
  tunnel_minor_casing: 'oklch(0.268 0.008 265)',
  tunnel_link_casing: 'oklch(0.268 0.008 265)',
  tunnel_major_casing: 'oklch(0.268 0.008 265)',
  tunnel_highway_casing: 'oklch(0.268 0.008 265)',
  tunnel_other: 'oklch(0.310 0.009 265)',
  tunnel_minor: 'oklch(0.310 0.009 265)',
  tunnel_link: 'oklch(0.318 0.009 265)',
  tunnel_major: 'oklch(0.328 0.009 265)',
  tunnel_highway: 'oklch(0.338 0.009 265)',
  bridges_other_casing: 'oklch(0.265 0.008 265)',
  bridges_minor_casing: 'oklch(0.265 0.008 265)',
  bridges_link_casing: 'oklch(0.265 0.008 265)',
  bridges_major_casing: 'oklch(0.263 0.008 265)',
  bridges_highway_casing: 'oklch(0.260 0.008 265)',
  bridges_other: 'oklch(0.331 0.009 265)',
  bridges_minor: 'oklch(0.331 0.009 265)',
  bridges_link: 'oklch(0.348 0.009 265)',
  bridges_major: 'oklch(0.358 0.010 265)',
  bridges_highway: 'oklch(0.371 0.010 265)',

  // Labels ride the ink ramp: places on muted, everything else on faint. Halos are the plane behind.
  city_label: 'oklch(0.720 0.006 265)',
  city_label_halo: 'oklch(0.285 0.008 265)',
  subplace_label: 'oklch(0.575 0.007 265)',
  subplace_label_halo: 'oklch(0.285 0.008 265)',
  state_label: 'oklch(0.545 0.007 265)',
  state_label_halo: 'oklch(0.285 0.008 265)',
  country_label: 'oklch(0.600 0.008 265)',
  ocean_label: 'oklch(0.520 0.007 265)',
  waterway_label: 'oklch(0.545 0.007 265)',
  peak_label: 'oklch(0.565 0.006 265)',
  roads_label_minor: 'oklch(0.525 0.006 265)',
  roads_label_minor_halo: 'oklch(0.285 0.008 265)',
  roads_label_major: 'oklch(0.610 0.007 265)',
  roads_label_major_halo: 'oklch(0.285 0.008 265)',
  address_label: 'oklch(0.555 0.006 265)',
  address_label_halo: 'oklch(0.285 0.008 265)',
} satisfies Partial<Theme>

const NEUTRAL_HUE = 265

const parse = (value: string) => {
  const color = parseColor(value)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!color) throw new Error(`basemap palette: ${value} is not a colour`)
  return color
}
const LAND = parse(BASEMAP.earth)
const SEA = parse(BASEMAP.water)

const OPPOSITE = { light: 'dark', dark: 'light' } as const

// High contrast holds the map's names and borders to what it asks of text and lines on the page.
const highTarget = (name: string) => {
  if (name === 'city_label') return HIGH_TARGETS.secondary
  if (name.includes('_label')) return HIGH_TARGETS.faint
  return name === 'boundaries' ? HIGH_TARGETS.nonText : 0
}

export type BasemapTheme = { dark: boolean; high: boolean; tokens: Record<TokenName, Oklch> }

const colorsFor = ({ dark, high, tokens }: BasemapTheme) => {
  const sea = tokens['map-sea']
  const land = mapLand(tokens, dark ? 'dark' : 'light')
  const hue = mapHue(tokens)
  const green = isBlueSea(sea)

  return (name: string, value: string) => {
    if (name === 'background' || name === 'water') return sea
    if (name === 'earth' || name.endsWith('_halo')) return land

    const color = parse(value)
    const neutral = color.h === NEUTRAL_HUE || !green
    const c = neutral ? Math.max(color.c, land.c) : color.c
    const h = neutral ? hue : color.h

    const inSea = name === 'ocean_label' || name === 'waterway_label'
    const ground = inSea ? sea : land
    const authored = inSea ? SEA : LAND
    const away = ground.l > 0.5 ? 'light' : 'dark'
    let toward: Polarity = color.l < authored.l ? OPPOSITE[away] : away
    // Ice stays lighter than land in light too, where every other cover is darker.
    if (name === 'glacier') toward = 'dark'
    const target = Math.max(contrast(color, authored), high ? highTarget(name) : 0)
    return fitted(solveLightness(ground, toward, target, c, h), c, h)
  }
}

// Protomaps' sea brings the rest of its light map with it, as Pug has it. Not in high contrast: its lettering is faint.
const PROTOMAPS_SEA = namedTheme('light').water
const PROTOMAPS_MAP: Partial<Theme> = {}

// Resolution touches a canvas, so it can't run at module scope: resolve on first use, per theme and mode.
const resolved = new WeakMap<BasemapTheme['tokens'], Partial<Theme>>()

/** protomaps' colours for the theme that's on. */
export const basemapPalette = (theme: BasemapTheme) => {
  if (!theme.dark && !theme.high && toHex(theme.tokens['map-sea']) === PROTOMAPS_SEA) return PROTOMAPS_MAP
  const known = resolved.get(theme.tokens)
  if (known) return known
  const colorOf = colorsFor(theme)
  const convert = (name: string, value: string) => cssColorToRgb(formatColor(colorOf(name, value)))
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(BASEMAP)) {
    if (typeof value === 'string') out[name] = convert(name, value)
    else out[name] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(k, v)]))
  }
  const palette = out as Partial<Theme>
  resolved.set(theme.tokens, palette)
  return palette
}
