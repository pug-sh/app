import { namedTheme } from 'protomaps-themes-base'
import { describe, expect, it, vi } from 'vitest'
import { contrast } from '@/lib/color/contrast'
import { hueGap, type Oklch, toHex } from '@/lib/color/oklch'
import { parseColor } from '@/lib/color/parse'
import { BUILTINS } from '@/theme/builtin'
import { compileVariant } from '@/theme/compile'
import { parseThemeObject } from '@/theme/format'
import type { Contrast, Polarity } from '@/theme/tokens'

// The real cssColorToRgb paints a canvas; return values unchanged so the oklch strings can be read back.
vi.mock('@/lib/maplibre', () => ({ cssColorToRgb: (value: string) => value }))

const { basemapPalette } = await import('./basemap-palette')

const POLARITIES = ['light', 'dark'] as const
const PINK = 'oklch(0.94 0.03 10)'

const colorsOf = (palette: object): Record<string, Oklch> =>
  Object.fromEntries(
    Object.entries(palette).flatMap(([name, value]) =>
      typeof value === 'string'
        ? [[name, parseColor(value) as Oklch]]
        : Object.entries(colorsOf(value)).map(([cover, color]) => [`${name}.${cover}`, color]),
    ),
  )

const drawMap = (polarity: Polarity, colors: Record<string, string> = {}, level: Contrast = 'standard') => {
  const parsed = parseThemeObject({ version: 1, name: 't', variants: { [polarity]: { colors } } })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  const access = { contrast: level, vision: 'standard' } as const
  const { tokens } = compileVariant({ id: 't', builtin: false, family: parsed.family, polarity, access })
  const palette = basemapPalette({ dark: polarity === 'dark', high: level === 'high', tokens })
  return { tokens, map: colorsOf(palette) }
}

describe.each(POLARITIES)('the %s map', polarity => {
  it('is drawn on the theme’s own sea', () => {
    const { tokens, map } = drawMap(polarity, { 'map-sea': PINK })
    for (const name of ['background', 'water']) expect(toHex(map[name]), name).toBe(toHex(tokens['map-sea']))
    expect(toHex(tokens['map-sea'])).toBe(toHex(parseColor(PINK) as Oklch))
  })

  // One left out would be protomaps' own, such as its turquoise sea.
  it('leaves none of protomaps’ own colours', () => {
    const { pois: _, ...stock } = namedTheme(polarity)
    const { map } = drawMap(polarity)
    expect(Object.keys(colorsOf(stock)).filter(name => !(name in map))).toEqual([])
  })

  it('draws faint green land beside a blue sea, and plain land beside any other', () => {
    const page = { background: polarity === 'light' ? 'oklch(0.97 0.01 330)' : 'oklch(0.2 0.02 330)' }
    const forest = (sea?: string) => drawMap(polarity, { ...page, ...(sea && { 'map-sea': sea }) }).map
    expect(hueGap(forest()['landcover.forest'].h, 155)).toBeLessThan(2)
    expect(hueGap(forest('oklch(0.7 0.1 250)')['landcover.forest'].h, 155)).toBeLessThan(2)
    for (const sea of [PINK, 'oklch(0.7 0.005 250)']) {
      expect(hueGap(forest(sea)['landcover.forest'].h, 330), sea).toBeLessThan(2)
      expect(hueGap(forest(sea)['landcover.barren'].h, 330), sea).toBeLessThan(2)
    }
  })

  // A pure grey has no hue, and reads as 0: red.
  it('lends a grey page’s map Pug’s hue', () => {
    const { map } = drawMap(polarity, { background: polarity === 'light' ? '#f5f5f5' : '#141414' })
    for (const name of ['city_label', 'highway', 'boundaries']) expect(hueGap(map[name].h, 286), name).toBeLessThan(1)
  })

  it('never draws ice darker than land', () => {
    const { map } = drawMap(polarity, { background: polarity === 'light' ? '#fffcfc' : '#292228' })
    for (const name of ['glacier', 'landcover.glacier']) expect(map[name].l, name).toBeGreaterThanOrEqual(map.earth.l)
  })

  it.each([
    ['city_label', 5.79],
    ['country_label', 3.64],
    ['boundaries', 1.77],
    ['highway', 1.38],
    ['landcover.forest', 1.04],
  ])('stands %s off the land by as much as in the other mode', (name, ratio) => {
    const { map } = drawMap(polarity)
    expect(contrast(map[name], map.earth)).toBeCloseTo(ratio, 1)
  })

  it.each(['oklch(0.25 0.05 250)', 'oklch(0.55 0.1 200)', 'oklch(0.95 0.02 60)'])(
    'names the oceans legibly on %s',
    sea => {
      const { map } = drawMap(polarity, { 'map-sea': sea })
      expect(contrast(map.ocean_label, map.water)).toBeGreaterThan(2.9)
    },
  )

  it('holds its lettering and borders to high contrast’s levels', () => {
    const { map } = drawMap(polarity, {}, 'high')
    expect(contrast(map.city_label, map.earth)).toBeGreaterThanOrEqual(7)
    for (const name of ['country_label', 'state_label', 'roads_label_minor'])
      expect(contrast(map[name], map.earth), name).toBeGreaterThanOrEqual(4.5)
    expect(contrast(map.ocean_label, map.water)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(map.boundaries, map.earth)).toBeGreaterThanOrEqual(3)
  })
})

describe('protomaps’ own sea', () => {
  const OWN_SEA = namedTheme('light').water
  const drawPug = (level: Contrast) => {
    const access = { contrast: level, vision: 'standard' } as const
    const { tokens } = compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light', access })
    expect(toHex(tokens['map-sea'])).toBe(OWN_SEA)
    return basemapPalette({ dark: false, high: level === 'high', tokens })
  }

  it('brings the rest of protomaps’ light map with it, for Pug and any theme that picks it', () => {
    expect(drawPug('standard')).toEqual({})
    expect(drawMap('light', { 'map-sea': OWN_SEA }).map).toEqual({})
  })

  // Protomaps' country names are 1.9:1 on its own land.
  it('brings only its colour to Pug in high contrast', () => {
    const map = colorsOf(drawPug('high'))
    expect(toHex(map.water)).toBe(OWN_SEA)
    expect(contrast(map.country_label, map.earth)).toBeGreaterThanOrEqual(4.5)
  })

  it('brings only its colour to a dark theme', () => {
    const { map } = drawMap('dark', { 'map-sea': OWN_SEA })
    expect(toHex(map.water)).toBe(OWN_SEA)
    expect(map.earth.l).toBeLessThan(0.4)
  })
})

it('puts the light map’s land on the theme’s card', () => {
  const { tokens, map } = drawMap('light', { background: '#f3f0eb', card: '#fbf8f4' })
  expect(toHex(map.earth)).toBe(toHex(tokens.card))
  expect(toHex(map.city_label_halo)).toBe(toHex(tokens.card))
})

it('puts a dark theme’s own card colour under a sea that isn’t blue, and in its roads', () => {
  const navy = { background: 'oklch(0.2 0.054 262)', card: 'oklch(0.245 0.062 261)' }
  expect(drawMap('dark', navy).map.earth.c).toBeLessThan(0.01)
  const { map } = drawMap('dark', { ...navy, 'map-sea': PINK })
  for (const name of ['earth', 'highway']) expect(map[name].c, name).toBeCloseTo(0.062, 3)
})

// What Pug's dark map has been since 2026-11-04, when the light one was still protomaps' own.
it.each([
  ['water', '#192329'],
  ['earth', '#2d2d32'],
  ['landcover.forest', '#29352d'],
  ['landcover.barren', '#312f2a'],
  ['minor_casing', '#29282d'],
  ['highway', '#434349'],
  ['boundaries', '#53535b'],
  ['city_label', '#a9a9ad'],
  ['country_label', '#84848a'],
  ['ocean_label', '#6d6d71'],
])('leaves Pug’s dark map as it was: %s', (name, before) => {
  const drawn = toHex(drawMap('dark').map[name])
  const channels = (hex: string) => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16))
  const moved = channels(drawn).map((channel, i) => Math.abs(channel - channels(before)[i]))
  expect(Math.max(...moved), `${drawn} for ${before}`).toBeLessThanOrEqual(2)
})

it('is drawn once a theme, since a page asks on every render', () => {
  const { tokens } = drawMap('light')
  const theme = { dark: false, high: false, tokens }
  expect(basemapPalette(theme)).toBe(basemapPalette({ ...theme }))
})
