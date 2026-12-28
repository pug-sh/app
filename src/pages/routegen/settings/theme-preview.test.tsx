import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ThemeLargePreview from '@/pages/routegen/settings/theme-large-preview'
import ThemePreview from '@/pages/routegen/settings/theme-preview'
import { VIVID } from '@/test/wear-theme'
import { BUILTINS } from '@/theme/builtin'
import { compileOnce } from '@/theme/compile'
import { parseThemeObject } from '@/theme/format'
import type { StyleSpec } from '@/theme/style'

const compiled = compileOnce({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light' })

const attributes = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll(`[${name}]`)].map(element => element.getAttribute(name))

const vivid = (style: StyleSpec) => {
  const parsed = parseThemeObject({ version: 1, name: 'Vivid', variants: { light: { ...VIVID, style } } })
  if (!parsed.ok) throw new Error('refused')
  return compileOnce({ id: 'vivid', builtin: false, family: parsed.family, polarity: 'light' })
}

describe('ThemePreview', () => {
  it('draws the primary and the link', () => {
    const { container } = render(<ThemePreview compiled={compiled} />)
    const fills = attributes(container, 'fill')
    expect(fills).toContain(compiled.vars['--primary'])
    expect(fills).toContain(compiled.vars['--link'])
  })

  it('draws a sidebar, a card and a canvas from the theme', () => {
    const { container } = render(<ThemePreview compiled={compiled} />)
    const fills = attributes(container, 'fill')
    expect(fills).toContain(compiled.vars['--background'])
    expect(fills).toContain(compiled.vars['--sidebar'])
    expect(fills).toContain(compiled.vars['--card'])
    expect(fills).toContain(compiled.vars['--foreground'])
  })

  it('draws its chart line in the first categorical colour', () => {
    const { container } = render(<ThemePreview compiled={compiled} />)
    expect(attributes(container, 'stroke')).toContain(compiled.data.categorical[0].line)
  })

  it('stays out of the accessibility tree', () => {
    const { container } = render(<ThemePreview compiled={compiled} />)
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('ThemePreview of a theme with a style', () => {
  const TILES = ['#1067f8', '#ff7a1f', '#9468ff', '#17b1f7', '#f7a814']

  it('draws each stat tile’s small chart in its colour, and the chart in the first one’s', () => {
    const theme = vivid({ stats: 'lines' })
    const { container } = render(<ThemePreview compiled={theme} />)
    const strokes = attributes(container, 'stroke')
    expect(strokes).toEqual(expect.arrayContaining(TILES))
    expect(strokes.filter(stroke => stroke === '#1067f8')).toHaveLength(2)
    // The first is picked, which its outline says.
    expect(strokes).toContain('#1067f880')
    expect(attributes(container, 'fill')).not.toContain(vivid({ stats: 'filled' }).style.stats[1].fill?.ground)
  })

  it('fills its stat tiles, and the first one solid', () => {
    const theme = vivid({ stats: 'filled' })
    const { container } = render(<ThemePreview compiled={theme} />)
    const [first, ...rest] = theme.style.stats.map(tile => tile.fill)
    const fills = attributes(container, 'fill')
    expect(fills).toContain(first?.picked.ground)
    expect(fills).not.toContain(first?.ground)
    expect(fills).toEqual(expect.arrayContaining(rest.map(fill => fill?.ground)))
    expect(attributes(container, 'stroke')).toContain(first?.picked.ink)
  })

  it('draws its line and the fill under it as strong as the theme does', () => {
    const strengths = (style: StyleSpec) => {
      const { container, unmount } = render(<ThemePreview compiled={vivid(style)} />)
      const line = container.querySelector('path[data-chart=line]')?.getAttribute('stroke-width')
      const fill = Number(container.querySelector('path[data-chart=fill]')?.getAttribute('opacity'))
      unmount()
      return { line, fill }
    }
    expect(strengths({ page: 'full' })).toEqual({ line: '1.5', fill: 0.16 })
    expect(strengths({ line: 3, area: 0.4 })).toEqual({ line: '2.25', fill: 0.24 })
  })

  it('outlines its tiles only where the theme does', () => {
    const outlined = vivid({ stats: 'lines' })
    const { container, unmount } = render(<ThemePreview compiled={outlined} />)
    expect(attributes(container, 'stroke')).toContain(outlined.vars['--border'])
    unmount()
    const cards = render(<ThemePreview compiled={vivid({ stats: 'lines', tiles: 'card' })} />)
    expect(attributes(cards.container, 'stroke')).not.toContain(outlined.vars['--border'])
  })
})

// Its line is three quarters of the app's, so under 1px it would only fade on a screen that can't draw it.
describe.each([
  ['ThemePreview', ThemePreview],
  ['ThemeLargePreview', ThemeLargePreview],
])('%s of a theme with a line under 1px', (_, Preview) => {
  afterEach(() => vi.unstubAllGlobals())

  const line = (ratio: number) => {
    vi.stubGlobal('devicePixelRatio', ratio)
    const { container, unmount } = render(<Preview compiled={vivid({ line: 0.6 })} />)
    const width = Number(container.querySelector('path[data-chart=line]')?.getAttribute('stroke-width'))
    unmount()
    return width
  }

  it('draws it from a line one of the screen’s pixels wide', () => {
    expect(line(1)).toBe(0.75)
  })

  it('draws it from the theme’s own where the screen’s pixels are fine enough', () => {
    expect(line(2)).toBeCloseTo(0.45, 10)
  })
})

// theme-fonts.test.ts shows what the attributes draw, inside a page in other fonts too.
describe('ThemeLargePreview', () => {
  it('names the theme’s fonts, and draws its titles, figures and page names in theirs', () => {
    const file = {
      version: 1,
      name: 'Set',
      fonts: { text: 'figtree', title: 'rubik', titleWeight: 600, nav: 'manrope', navWeight: 300 },
      variants: { light: {} },
    }
    const parsed = parseThemeObject(file)
    if (!parsed.ok) throw new Error('refused')
    const theme = compileOnce({ id: 'set', builtin: false, family: parsed.family, polarity: 'light' })
    const { container } = render(<ThemeLargePreview compiled={theme} />)
    expect(container.firstElementChild?.outerHTML).toMatch(
      /^<div [^>]*data-text-font="figtree" data-title-font="rubik" data-title-weight="600" data-nav-font="manrope" data-nav-weight="300" data-code-font="geist-mono"/,
    )
    expect(container.firstElementChild?.classList).toContain('font-sans')
    const [open, page] = screen.getAllByText('Overview')
    expect(page.classList).toContain('font-title')
    for (const name of [open, screen.getByText('Insights'), screen.getByText('Profiles')]) {
      expect(name.classList).toContain('font-(family-name:--nav-font)')
      expect(name.classList).toContain('font-(--nav-weight)')
    }
    expect(screen.getByText('Pug').classList).not.toContain('font-(family-name:--nav-font)')
    expect(screen.getByText('12,480').classList).toContain('font-title')
    // Medium in Pug, so a theme's weight counts once it's heavier.
    expect(screen.getByText('Signups by week').classList).toContain('font-[max(500,var(--title-weight))]')
  })

  it('names Pug’s too, or it would take the page’s', () => {
    const { container } = render(<ThemeLargePreview compiled={compiled} />)
    expect(container.firstElementChild?.getAttribute('data-text-font')).toBe('inter')
    expect(container.firstElementChild?.getAttribute('data-title-weight')).toBe('400')
  })
})
