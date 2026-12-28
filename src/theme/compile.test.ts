import { expect, it } from 'vitest'
import clay from './__fixtures__/clay.json'
import { compileOnce, compileVariant } from './compile'
import { parseThemeObject } from './format'
import { ACCESS_MODES, type AccessMode, STANDARD_ACCESS } from './tokens'

const [, HIGH, , BOTH] = ACCESS_MODES

const parsed = parseThemeObject(clay)
if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
const input = { id: 'clay', builtin: false, family: parsed.family, polarity: 'light' as const }

it('compiles a family once per polarity and mode', () => {
  const standard = compileOnce(input)
  expect(compileOnce({ ...input })).toBe(standard)
  expect(compileOnce({ ...input, access: STANDARD_ACCESS })).toBe(standard)
  expect(compileOnce({ ...input, access: HIGH })).not.toBe(standard)
  expect(compileOnce({ ...input, access: HIGH })).toBe(compileOnce({ ...input, access: HIGH }))
  expect(compileOnce({ ...input, polarity: 'dark' })).not.toBe(standard)
})

it('says which mode it compiled', () => {
  expect(compileVariant({ ...input, access: BOTH })).toMatchObject({ contrast: 'high', vision: 'colourblind' })
  expect(compileVariant(input)).toMatchObject({ contrast: 'standard', vision: 'standard' })
})

// Anything that caches colours keys on the revision, so a mode that repaints has to move it.
it('gives each mode a revision of its own', () => {
  const revisions = ACCESS_MODES.map(access => compileVariant({ ...input, access }).revision)
  expect(new Set(revisions).size).toBe(4)
})

// The frame and the charts repaint with the style alone, so a memo keyed on the revision has to see it move.
it('gives a theme another revision when only its style changes', () => {
  const styled = (style?: object) => {
    const { light } = clay.variants
    const file = parseThemeObject({ ...clay, variants: { light: { ...light, ...(style && { style }) } } })
    if (!file.ok) throw new Error(JSON.stringify(file.issues))
    return compileVariant({ ...input, family: file.family }).revision
  }
  expect(new Set([styled(), styled({ page: 'inset' }), styled({ line: 3 }), styled({ bars: 0.4 })]).size).toBe(4)
})

// The y labels' column is sized to the font, so what's sized from it has to move too. A file that spells out Pug's own
// fonts is drawn as one that names none.
it('gives a theme another revision when only its fonts change', () => {
  const inFonts = (fonts?: object) => {
    const file = parseThemeObject({ ...clay, fonts })
    if (!file.ok) throw new Error(JSON.stringify(file.issues))
    return compileVariant({ ...input, family: file.family })
  }
  expect(inFonts({ text: 'figtree' }).fonts).toEqual({
    text: 'figtree',
    title: 'figtree',
    titleWeight: 400,
    nav: 'figtree',
    navWeight: 400,
    code: 'geist-mono',
  })
  expect(inFonts({ text: 'figtree' }).revision).not.toBe(inFonts().revision)
  expect(inFonts({ text: 'inter', titleWeight: 400 }).revision).toBe(inFonts().revision)
})

// As with a thin line: light lettering is a matter of looks, and whoever picks high contrast needs to read it.
it.each(['titleWeight', 'navWeight'] as const)('sets no %s lighter than Pug’s in high contrast', key => {
  const weightAt = (weight: number, access: AccessMode) => {
    const file = parseThemeObject({ ...clay, fonts: { [key]: weight } })
    if (!file.ok) throw new Error(JSON.stringify(file.issues))
    return compileVariant({ ...input, family: file.family, access }).fonts[key]
  }
  for (const vision of ['standard', 'colourblind'] as const) {
    expect(weightAt(300, { contrast: 'high', vision })).toBe(400)
    expect(weightAt(600, { contrast: 'high', vision })).toBe(600)
    expect(weightAt(300, { contrast: 'standard', vision })).toBe(300)
  }
})
