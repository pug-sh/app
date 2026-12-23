import { describe, expect, it, vi } from 'vitest'
import { formatColor, parseColor } from '@/lib/color/parse'
import { BUILTINS } from '@/theme/builtin'

// The real cssColorToRgb paints a canvas; return values unchanged so the oklch strings compare.
vi.mock('@/lib/maplibre', () => ({ cssColorToRgb: (value: string) => value }))

const { basemapPalette, DARK_BASEMAP, LIGHT_BASEMAP, rebaseDarkEntry } = await import('./basemap-palette')

const canonical = (value: string) => formatColor(parseColor(value) as NonNullable<ReturnType<typeof parseColor>>)
const pugDark = BUILTINS.pug.variants.dark?.colors

describe('the dark basemap', () => {
  it('is exactly the authored palette on the card it was authored against', () => {
    const palette = basemapPalette({ dark: true, cardL: 0.215, neutralHue: 265 }) as Record<
      string,
      string | Record<string, string>
    >
    for (const [key, value] of Object.entries(DARK_BASEMAP)) {
      const got = palette[key]
      if (typeof value === 'string') expect(canonical(got as string), key).toBe(canonical(value))
      else
        for (const [k, v] of Object.entries(value))
          expect(canonical((got as Record<string, string>)[k]), `${key}.${k}`).toBe(canonical(v))
    }
  })

  it('seats itself on Pug dark’s card like any other theme’s', () => {
    const cardL = pugDark?.card?.l as number
    const neutralHue = pugDark?.background?.h as number
    const palette = basemapPalette({ dark: true, cardL, neutralHue }) as Record<string, string>
    expect(palette.background).toBe(rebaseDarkEntry(DARK_BASEMAP.background, cardL, neutralHue))
  })

  it('seats itself on another dark canvas, keeping water and vegetation hues', () => {
    expect(rebaseDarkEntry('oklch(0.285 0.008 265)', 0.255, 300)).toBe('oklch(0.325 0.008 300)')
    expect(rebaseDarkEntry('oklch(0.235 0.018 235)', 0.255, 300)).toBe('oklch(0.275 0.018 235)')
  })
})

describe('the light basemap', () => {
  it('takes the canvas hue for its greys, and keeps the water its own', () => {
    const palette = basemapPalette({ dark: false, cardL: 1, neutralHue: 300 }) as Record<string, string>
    expect(palette.earth).toBe('oklch(0.972 0.003 300)')
    expect(palette.water).toBe(canonical(LIGHT_BASEMAP.water))
  })
})
