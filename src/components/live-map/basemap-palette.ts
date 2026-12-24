import type { Theme } from 'protomaps-themes-base'

import { formatColor, parseColor } from '@/lib/color/parse'
import { cssColorToRgb } from '@/lib/maplibre'

// Both modes are overridden. Light drops protomaps' turquoise sea and green land for the app's own
// greys, so the visitor markers are the strongest colour on it. Dark's ocean sat at the same
// lightness as the app's header bar, so the map had no top edge and read as a hole in the
// chrome rather than a surface. Since shadows don't register on dark, elevation there is carried by
// fill (the same reason card and popover sit above the canvas), so the map is lifted to match.
// Everything is re-based on the app's ladder (hue 265 for neutrals, ink on the muted/faint tiers)
// with a hint of the vegetation hues, too faint to compete with the visitor markers.

// Authored in oklch to match the Pug preset (theme/presets/pug.ts); resolved to rgb below since MapLibre parses neither
// oklch nor var().
export const DARK_BASEMAP = {
  background: 'oklch(0.235 0.014 265)',
  earth: 'oklch(0.285 0.008 265)',
  water: 'oklch(0.235 0.014 265)',

  glacier: 'oklch(0.302 0.006 265)',
  sand: 'oklch(0.290 0.005 95)',
  beach: 'oklch(0.290 0.005 95)',
  park_a: 'oklch(0.293 0.007 150)',
  park_b: 'oklch(0.300 0.010 152)',
  wood_a: 'oklch(0.295 0.008 152)',
  wood_b: 'oklch(0.302 0.011 152)',
  scrub_a: 'oklch(0.293 0.006 145)',
  scrub_b: 'oklch(0.298 0.008 145)',
  zoo: 'oklch(0.294 0.006 150)',
  military: 'oklch(0.294 0.008 265)',
  hospital: 'oklch(0.294 0.003 25)',
  industrial: 'oklch(0.297 0.003 60)',
  school: 'oklch(0.294 0.004 60)',
  pedestrian: 'oklch(0.294 0.008 265)',
  aerodrome: 'oklch(0.297 0.008 265)',
  runway: 'oklch(0.320 0.008 265)',
  pier: 'oklch(0.294 0.009 265)',
  buildings: 'oklch(0.315 0.009 265)',
  landcover: {
    grassland: 'oklch(0.293 0.007 148)',
    barren: 'oklch(0.291 0.005 92)',
    urban_area: 'oklch(0.305 0.009 265)',
    farmland: 'oklch(0.294 0.006 140)',
    glacier: 'oklch(0.302 0.006 265)',
    scrub: 'oklch(0.292 0.005 120)',
    forest: 'oklch(0.298 0.009 155)',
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

// Light's land, water and labels. Water keeps a hue of its own: at the page's it reads lavender. Roads stay protomaps' own whites and greys, which already sit on this ground.
export const LIGHT_BASEMAP = {
  background: 'oklch(0.905 0.018 250)',
  earth: 'oklch(0.972 0.003 265)',
  water: 'oklch(0.905 0.018 250)',

  glacier: 'oklch(0.985 0.002 265)',
  sand: 'oklch(0.965 0.007 90)',
  beach: 'oklch(0.962 0.009 90)',
  park_a: 'oklch(0.958 0.011 150)',
  park_b: 'oklch(0.945 0.016 150)',
  wood_a: 'oklch(0.956 0.011 152)',
  wood_b: 'oklch(0.943 0.016 152)',
  scrub_a: 'oklch(0.960 0.009 145)',
  scrub_b: 'oklch(0.948 0.013 145)',
  zoo: 'oklch(0.955 0.010 150)',
  military: 'oklch(0.960 0.004 265)',
  hospital: 'oklch(0.960 0.006 25)',
  industrial: 'oklch(0.957 0.004 265)',
  school: 'oklch(0.960 0.005 60)',
  pedestrian: 'oklch(0.962 0.003 265)',
  aerodrome: 'oklch(0.952 0.004 265)',
  runway: 'oklch(0.925 0.005 265)',
  buildings: 'oklch(0.930 0.004 265)',
  landcover: {
    grassland: 'oklch(0.960 0.009 148)',
    barren: 'oklch(0.965 0.006 92)',
    urban_area: 'oklch(0.957 0.004 265)',
    farmland: 'oklch(0.962 0.008 140)',
    glacier: 'oklch(0.985 0.002 265)',
    scrub: 'oklch(0.963 0.007 120)',
    forest: 'oklch(0.953 0.012 155)',
  },
  boundaries: 'oklch(0.760 0.010 265)',

  city_label: 'oklch(0.380 0.013 265)',
  city_label_halo: 'oklch(0.985 0.002 265)',
  subplace_label: 'oklch(0.560 0.014 265)',
  subplace_label_halo: 'oklch(0.985 0.002 265)',
  state_label: 'oklch(0.620 0.014 265)',
  state_label_halo: 'oklch(0.985 0.002 265)',
  country_label: 'oklch(0.540 0.014 265)',
  ocean_label: 'oklch(0.600 0.030 250)',
  waterway_label: 'oklch(0.600 0.030 250)',
} satisfies Partial<Theme>

// DARK_BASEMAP was authored against a card at L 0.215 with neutrals at hue 265 (Pug dark's before the
// 2026-11-04 retune). Every dark theme, Pug's included, gets the map seated on its own canvas: lightness
// moves by the card's offset, neutrals and water take the canvas hue, and vegetation keeps its own.
const AUTHORED_CARD_L = 0.215
const NEUTRAL_HUE = 265

export type BasemapTheme = { dark: boolean; cardL: number; neutralHue: number }

export const rebaseDarkEntry = (value: string, cardL: number, neutralHue: number) => {
  const parsed = parseColor(value)
  if (!parsed) throw new Error(`basemap palette: ${value} is not a colour`)
  return formatColor({
    ...parsed,
    l: parsed.l + (cardL - AUTHORED_CARD_L),
    h: parsed.h === NEUTRAL_HUE ? neutralHue : parsed.h,
  })
}

// Resolution touches a canvas, so it can't run at module scope: resolve on first use, per canvas.
const resolved = new Map<string, Partial<Theme>>()

const rehueLightEntry = (value: string, neutralHue: number) => {
  const parsed = parseColor(value)
  if (!parsed) throw new Error(`basemap palette: ${value} is not a colour`)
  return formatColor(parsed.h === NEUTRAL_HUE ? { ...parsed, h: neutralHue } : parsed)
}

/** Overrides for the protomaps theme. Dark sits on the active theme's canvas; light takes only its hue. */
export const basemapPalette = (theme: BasemapTheme) => {
  const key = `${theme.dark}|${theme.cardL}|${theme.neutralHue}`
  const hit = resolved.get(key)
  if (hit) return hit
  const seat = (value: string) =>
    theme.dark ? rebaseDarkEntry(value, theme.cardL, theme.neutralHue) : rehueLightEntry(value, theme.neutralHue)
  const convert = (value: string) => cssColorToRgb(seat(value))
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(theme.dark ? DARK_BASEMAP : LIGHT_BASEMAP)) {
    if (typeof value === 'string') out[name] = convert(value)
    else out[name] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v)]))
  }
  const palette = out as Partial<Theme>
  resolved.set(key, palette)
  return palette
}
