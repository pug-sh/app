import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { applyCompiledTheme } from './apply'
import { BUILTINS } from './builtin'
import { compileVariant } from './compile'
import { FONT_ATTRIBUTES } from './fonts'
import { parseThemeObject } from './format'
import { ACCESS_MODES, STANDARD_ACCESS, TOKENS } from './tokens'

const root = document.documentElement
const inline = () => TOKENS.filter(t => root.style.getPropertyValue(`--${t}`) !== '')
const grape = (() => {
  const parsed = parseThemeObject({
    version: 1,
    name: 'Grape',
    variants: { dark: { colors: { background: '#1e1b2e' } } },
  })
  if (!parsed.ok) throw new Error('grape did not parse')
  return parsed.family
})()

beforeEach(() => {
  root.className = ''
  root.removeAttribute('data-theme')
  root.removeAttribute('style')
})

describe('applyCompiledTheme', () => {
  it('leaves Pug to the stylesheet: the class, no attribute, no inline variables', () => {
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'dark' }))
    expect(root.classList.contains('dark')).toBe(true)
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(inline()).toEqual([])
  })

  it('applies an installed theme as inline variables', () => {
    const compiled = compileVariant({ id: 'installed-grape', builtin: false, family: grape, polarity: 'dark' })
    applyCompiledTheme(compiled)
    expect(root.style.getPropertyValue('--background')).toBe(compiled.vars['--background'])
    expect(inline()).toHaveLength(TOKENS.length)
  })

  // When the active installed theme goes away, nothing of it may stay on <html>,
  // including variables the first-paint script set before React loaded.
  it('clears every inline variable when a built-in takes over, including ones it never set', () => {
    root.style.setProperty('--background', 'oklch(0.236563 0.03305 290.061)')
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light' }))
    expect(inline()).toEqual([])
    expect(root.classList.contains('dark')).toBe(false)
  })

  it.each([
    [ACCESS_MODES[1], 'pug-high-contrast'],
    [ACCESS_MODES[2], 'pug-colourblind'],
    [ACCESS_MODES[3], 'pug-high-contrast-colourblind'],
  ])('selects Pug’s mode by attribute, with no inline variables', (access, key) => {
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light', access }))
    expect(root.getAttribute('data-theme')).toBe(key)
    expect(inline()).toEqual([])
  })

  // The sign-in pages read it, and `data-theme` is absent under an installed theme.
  it('says when high contrast is on, whatever the theme', () => {
    const compile = (access = STANDARD_ACCESS) =>
      compileVariant({ id: 'grape', builtin: false, family: grape, polarity: 'dark', access })
    applyCompiledTheme(compile(ACCESS_MODES[1]))
    expect(root.getAttribute('data-contrast')).toBe('high')
    expect(root.hasAttribute('data-theme')).toBe(false)
    applyCompiledTheme(compile())
    expect(root.hasAttribute('data-contrast')).toBe(false)
  })

  // Tailwind says nothing of a variant that matches no page, so each is read from the stylesheet and tried on one.
  // What :is() or :not() holds, as happy-dom matches nothing with a descendant in it.
  it.each([
    ['full-page', { page: 'full' }, { page: 'inset' }],
    ['full-page', {}, { page: 'inset' }],
    ['card-tiles', { tiles: 'card' }, { tiles: 'outline' }],
    ['card-tiles', { tiles: 'card' }, {}],
  ])('turns the %s: variant on under %j and off under %j', (variant, on, off) => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')
    const rule = css.match(new RegExp(`^@custom-variant ${variant} \\(&:(is|not)\\((.+)\\)\\);$`, 'm'))
    const isOn = (style: object) => {
      const parsed = parseThemeObject({ version: 1, name: 'Vivid', variants: { dark: { style } } })
      if (!parsed.ok) throw new Error('vivid did not parse')
      applyCompiledTheme(compileVariant({ id: 'vivid', builtin: false, family: parsed.family, polarity: 'dark' }))
      return document.body.matches(rule?.[2] ?? 'never') === (rule?.[1] === 'is')
    }
    expect([isOn(on), isOn(off)]).toEqual([true, false])
  })

  it('takes both off again when another theme takes over', () => {
    root.setAttribute('data-page', 'inset')
    root.setAttribute('data-tiles', 'card')
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light' }))
    expect(root.hasAttribute('data-page') || root.hasAttribute('data-tiles')).toBe(false)
  })

  it('names the fonts a theme sets that aren’t Pug’s, and takes them off for the next theme', () => {
    const fonts = { title: 'rubik', titleWeight: 600, nav: 'figtree', navWeight: 300 }
    const file = { version: 1, name: 'Loud', fonts, variants: { light: {} } }
    const parsed = parseThemeObject(file)
    if (!parsed.ok) throw new Error('loud did not parse')
    applyCompiledTheme(compileVariant({ id: 'loud', builtin: false, family: parsed.family, polarity: 'light' }))
    const named = () => FONT_ATTRIBUTES.map(name => root.getAttribute(name))
    expect(named()).toEqual([null, 'rubik', '600', 'figtree', '300', null])
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light' }))
    expect(named()).toEqual([null, null, null, null, null, null])
  })

  it('leaves no attribute on Pug at standard, once a mode is switched off', () => {
    root.setAttribute('data-theme', 'pug-colourblind')
    applyCompiledTheme(compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light' }))
    expect(root.hasAttribute('data-theme')).toBe(false)
  })
})
