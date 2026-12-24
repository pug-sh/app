import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { create, type Font } from 'fontkit'
import { describe, expect, it } from 'vitest'
import { CODE_FONTS, compileFonts, fontAttributes, fontMarks, TEXT_FONTS, TITLE_WEIGHTS } from './fonts'

// The layout is drawn to Inter's widths, and a routine update of a font package can change that font's, so every font a
// theme can name is measured from the file it ships as.
const inPackage = (id: string, file: string) =>
  readFileSync(join(process.cwd(), 'node_modules/@fontsource-variable', id, file))
const at = (id: string, wght: number) =>
  (create(inPackage(id, `files/${id}-latin-wght-normal.woff2`)) as Font).getVariation({ wght })
// In em, with the tabular digits every figure asks for.
const width = (font: Font, text: string) => font.layout(text, ['tnum']).advanceWidth / font.unitsPerEm

const listed = Object.entries({ ...TEXT_FONTS, ...CODE_FONTS })

describe.each(listed)('%s', (id, family) => {
  const css = inPackage(id, 'index.css').toString()

  it('is the family its package declares, from 400 to 700', () => {
    expect(new Set(Array.from(css.matchAll(/font-family: '([^']+)'/g), ([, name]) => name))).toEqual(new Set([family]))
    for (const [, least, most] of css.matchAll(/font-weight: (\d+) (\d+)/g)) {
      expect(Number(least)).toBeLessThanOrEqual(TITLE_WEIGHTS[0])
      expect(Number(most)).toBeGreaterThanOrEqual(TITLE_WEIGHTS[TITLE_WEIGHTS.length - 1])
    }
    expect(css).toMatch(/font-weight: \d+ \d+/)
  })

  // The licence asks for both in every copy.
  it('has its licence and its copyright in the notice', () => {
    expect(JSON.parse(inPackage(id, 'package.json').toString()).license).toBe('OFL-1.1')
    const notice = readFileSync(join(process.cwd(), 'public/typefaces/NOTICE.md'), 'utf8')
    expect(notice).toContain(`- **${family.replace(' Variable', '')}**: ${at(id, 400).copyright}\n`)
    expect(notice).toContain('SIL OPEN FONT LICENSE Version 1.1')
  })

  // 12px is the smallest type there is, and it's Inter's 12px.
  it('has small letters about as tall as Inter’s', () => {
    const tall = (font: Font) => font.layout('x').glyphs[0].bbox.maxY / font.unitsPerEm
    expect(tall(at(id, 400)) / tall(at('inter', 400))).toBeGreaterThan(0.89)
  })
})

describe.each(Object.keys(TEXT_FONTS))('%s as the title font', id => {
  it.each(TITLE_WEIGHTS)('keeps every digit one width at %d, and no wider than a KPI’s figure allows', weight => {
    const font = at(id, weight)
    const widths = Array.from('0123456789', digit => width(font, digit))
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.0005)
    // figureEms in kpi-tile.tsx counts 8px of 12 for each.
    expect(Math.max(...widths)).toBeLessThanOrEqual(8 / 12)
  })

  // STAT_FIGURE is 24% of its tile's inner width, tracked in by 0.025em. Past that it takes from the tile's own padding.
  it.each(TITLE_WEIGHTS)('fits the widest stat figure in its tile at %d', weight => {
    const figure = '23h 59m'
    expect((width(at(id, weight), figure) - 0.025 * figure.length) * 0.24).toBeLessThan(1.03)
  })
})

describe('compileFonts', () => {
  it('is Pug’s own for a theme that names none', () => {
    expect(compileFonts()).toEqual({ text: 'inter', title: 'inter', titleWeight: 400, code: 'geist-mono' })
  })

  it('draws titles in the text font until a theme names one for them', () => {
    expect(compileFonts({ text: 'figtree' }).title).toBe('figtree')
    expect(compileFonts({ text: 'figtree', title: 'inter' }).title).toBe('inter')
  })
})

describe('the attributes', () => {
  it('say all four, for a preview that must not take the page’s', () => {
    expect(fontAttributes(compileFonts({ title: 'rubik', titleWeight: 600 }))).toEqual({
      'data-text-font': 'inter',
      'data-title-font': 'rubik',
      'data-title-weight': '600',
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
})
