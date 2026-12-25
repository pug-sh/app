import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Font } from 'fontkit'
import { describe, expect, it } from 'vitest'
import { fontAt, fontStylesheet, fromFontPackage } from '../test/font-file'
import { CODE_FONTS, compileFonts, fontAttributes, fontMarks, NAV_WEIGHTS, TEXT_FONTS, TITLE_WEIGHTS } from './fonts'

// The layout is drawn to Inter's widths, and a routine update of a font package can change that font's, so every font a
// theme can name is measured from the file it ships as. label-fonts.test.ts holds the charts' labels to the same.
// In em, with the tabular digits every figure asks for.
const width = (font: Font, text: string) => font.layout(text, ['tnum']).advanceWidth / font.unitsPerEm

const listed = Object.entries({ ...TEXT_FONTS, ...CODE_FONTS })

describe.each(listed)('%s', (id, family) => {
  const css = fontStylesheet(id)

  it('is the family its package declares, at every weight a title can have', () => {
    expect(new Set(Array.from(css.matchAll(/font-family: '([^']+)'/g), ([, name]) => name))).toEqual(new Set([family]))
    for (const [, least, most] of css.matchAll(/font-weight: (\d+) (\d+)/g)) {
      expect(Number(least)).toBeLessThanOrEqual(TITLE_WEIGHTS[0])
      expect(Number(most)).toBeGreaterThanOrEqual(TITLE_WEIGHTS[TITLE_WEIGHTS.length - 1])
    }
    expect(css).toMatch(/font-weight: \d+ \d+/)
  })

  // The licence asks for both in every copy.
  it('has its licence and its copyright in the notice', () => {
    expect(JSON.parse(fromFontPackage(id, 'package.json').toString()).license).toBe('OFL-1.1')
    const notice = readFileSync(join(process.cwd(), 'public/typefaces/NOTICE.md'), 'utf8')
    expect(notice).toContain(`- **${family.replace(' Variable', '')}**: ${fontAt(id).copyright}\n`)
    expect(notice).toContain('SIL OPEN FONT LICENSE Version 1.1')
  })

  // 12px is the smallest type there is, and it's Inter's 12px.
  it('has small letters about as tall as Inter’s', () => {
    const tall = (font: Font) => font.layout('x').glyphs[0].bbox.maxY / font.unitsPerEm
    expect(tall(fontAt(id)) / tall(fontAt('inter'))).toBeGreaterThan(0.89)
  })
})

// The open page's name is 100 bolder than the rest, and a font without that weight would draw them all alike.
it.each(Object.keys(TEXT_FONTS))('%s has a bolder step above every weight a page name can have', id => {
  const boldest = Array.from(fontStylesheet(id).matchAll(/font-weight: \d+ (\d+)/g), ([, most]) => Number(most))
  expect(Math.min(...boldest)).toBeGreaterThanOrEqual(NAV_WEIGHTS[NAV_WEIGHTS.length - 1] + 100)
})

describe.each(Object.keys(TEXT_FONTS))('%s as the title font', id => {
  it.each(TITLE_WEIGHTS)('keeps every digit one width at %d, and no wider than a KPI’s figure allows', weight => {
    const font = fontAt(id, { wght: weight })
    const widths = Array.from('0123456789', digit => width(font, digit))
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.0005)
    // figureEms in kpi-tile.tsx counts 8px of 12 for each.
    expect(Math.max(...widths)).toBeLessThanOrEqual(8 / 12)
  })

  // STAT_FIGURE is 24% of its tile's inner width, tracked in by 0.025em. Past that it takes from the tile's own padding.
  it.each(TITLE_WEIGHTS)('fits the widest stat figure in its tile at %d', weight => {
    const figure = '23h 59m'
    expect((width(fontAt(id, { wght: weight }), figure) - 0.025 * figure.length) * 0.24).toBeLessThan(1.03)
  })
})

// Drawn from its plain file, a large figure has the strokes of a small one.
it('draws Source Serif’s large figures finer than its small ones', () => {
  const zero = (px: number) => width(fontAt('source-serif-4', { wght: 300, px }), '0')
  expect(zero(36)).toBeLessThan(zero(12))
})

describe('compileFonts', () => {
  it('is Pug’s own for a theme that names none', () => {
    expect(compileFonts()).toEqual({
      text: 'inter',
      title: 'inter',
      titleWeight: 400,
      nav: 'inter',
      navWeight: 400,
      code: 'geist-mono',
    })
  })

  it.each(['title', 'nav'] as const)('draws the %s in the text font until a theme names one for it', key => {
    expect(compileFonts({ text: 'figtree' })[key]).toBe('figtree')
    expect(compileFonts({ text: 'figtree', [key]: 'inter' })[key]).toBe('inter')
  })

  it('leaves the nav out of a title font', () => {
    expect(compileFonts({ title: 'rubik', titleWeight: 700 })).toMatchObject({ nav: 'inter', navWeight: 400 })
  })
})

describe('the attributes', () => {
  it('say every one, for a preview that must not take the page’s', () => {
    expect(fontAttributes(compileFonts({ title: 'rubik', titleWeight: 600 }))).toEqual({
      'data-text-font': 'inter',
      'data-title-font': 'rubik',
      'data-title-weight': '600',
      'data-nav-font': 'inter',
      'data-nav-weight': '400',
      'data-code-font': 'geist-mono',
    })
  })

  it('mark on the page only what isn’t Pug’s', () => {
    expect(fontMarks(compileFonts())).toEqual({})
    expect(fontMarks(compileFonts({ text: 'figtree', title: 'inter' }))).toEqual({ 'data-text-font': 'figtree' })
    expect(fontMarks(compileFonts({ text: 'figtree', titleWeight: 700, code: 'jetbrains-mono' }))).toEqual({
      'data-text-font': 'figtree',
      'data-title-font': 'figtree',
      'data-title-weight': '700',
      'data-code-font': 'jetbrains-mono',
    })
  })

  // Unmarked, the nav is drawn in the text font and not in Pug's, so there it's Inter that needs saying.
  it('mark the nav only where it isn’t in the text font', () => {
    expect(fontMarks(compileFonts({ nav: 'figtree', navWeight: 300 }))).toEqual({
      'data-nav-font': 'figtree',
      'data-nav-weight': '300',
    })
    expect(fontMarks(compileFonts({ text: 'figtree', title: 'inter', nav: 'inter' }))).toEqual({
      'data-text-font': 'figtree',
      'data-nav-font': 'inter',
    })
  })
})
