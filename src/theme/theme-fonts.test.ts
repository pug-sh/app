import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyCompiledTheme } from './apply'
import { compileVariant } from './compile'
import {
  CODE_FONTS,
  compileFonts,
  FONT_ATTRIBUTES,
  type FontSpec,
  fontAttributes,
  NAV_WEIGHTS,
  TEXT_FONTS,
  TITLE_WEIGHTS,
} from './fonts'
import { parseThemeObject } from './format'

// The stylesheets as they ship. Vitest loads no CSS, so the generated fonts and the rules index.css draws with them are
// read from the files, less what only Tailwind understands.
const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')
const generated = read('src/theme/generated/theme-fonts.css').replace(/^@import .*$/gm, '')
const index = read('src/index.css')
const between = (from: string, to: string) => index.slice(index.indexOf(from) + from.length, index.indexOf(to))
const base = between('@layer base {', '\n}\n\n@layer components {').replace(/@apply [^;]+;/g, '')
const utility = index.match(/^@utility font-title \{[^}]+\}/m)?.[0].replace('@utility ', '.') ?? ''
// What Tailwind makes of the theme's font variables: a class each, their value inline, and the page's own font.
const mapped = (name: string) => index.match(new RegExp(`^  --font-${name}: ([^;]+);`, 'm'))?.[1] ?? 'none'
const classes = ['sans', 'mono', 'heading'].map(name => `.font-${name} { font-family: ${mapped(name)} }`)
classes.push(`.font-mono { font-feature-settings: ${mapped('mono--font-feature-settings')} }`)
// The two classes a page's name has in the sidebar (sidebar-nav.tsx).
classes.push('.page-name { font-family: var(--nav-font); font-weight: var(--nav-weight) }')

const root = document.documentElement
const page = (html: string) => {
  document.body.innerHTML = html
  return (selector: string) => {
    const element = document.querySelector(selector)
    if (!element) throw new Error(`nothing matches ${selector}`)
    return getComputedStyle(element)
  }
}
const apply = (fonts?: FontSpec) => {
  const file = { version: 1, name: 'Loud', fonts, variants: { light: { colors: { background: '#ffffff' } } } }
  const parsed = parseThemeObject(file)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  applyCompiledTheme(compileVariant({ id: 'loud', builtin: false, family: parsed.family, polarity: 'light' }))
}
const family = (style: CSSStyleDeclaration) => style.fontFamily.split(',')[0].replaceAll(/["']/g, '')
const attributes = (fonts: FontSpec) =>
  Object.entries(fontAttributes(compileFonts(fonts)))
    .map(([name, value]) => `${name}="${value}"`)
    .join(' ')

beforeEach(() => {
  const style = document.createElement('style')
  style.id = 'fonts'
  style.textContent = [`html { font-family: ${mapped('sans')} }`, generated, base, ...classes, utility].join('\n')
  document.head.append(style)
})
afterEach(() => {
  document.getElementById('fonts')?.remove()
  document.body.innerHTML = ''
  for (const name of FONT_ATTRIBUTES) root.removeAttribute(name)
  root.removeAttribute('style')
})

const SAMPLE = `
  <h2>Active users</h2>
  <p>In the last 7 days</p>
  <p class="text-3xl">27,412</p>
  <p class="font-title">125</p>
  <p class="font-heading">Add a filter</p>
  <div class="markdown-body"><h3>Notes</h3></div>
  <a class="page-name">Insights</a>
  <code class="font-mono">usr_01</code>`
const TITLES = ['h2', '.text-3xl', '.font-title', '.markdown-body h3']

describe('a page in a theme’s fonts', () => {
  it('is Pug’s until a theme names one', () => {
    apply()
    const at = page(SAMPLE)
    for (const selector of [...TITLES, '.page-name']) {
      expect([family(at(selector)), at(selector).fontWeight], selector).toEqual(['Inter Variable', '400'])
    }
    expect(family(at('p'))).toBe('Inter Variable')
    expect(family(at('code'))).toBe('Geist Mono Variable')
  })

  it.each(Object.entries(TEXT_FONTS))('draws text, titles, figures and page names in %s', (id, name) => {
    apply({ text: id as keyof typeof TEXT_FONTS })
    const at = page(SAMPLE)
    for (const selector of [...TITLES, 'p', '.page-name']) expect(family(at(selector)), selector).toBe(name)
    expect(family(at('code'))).toBe('Geist Mono Variable')
  })

  it.each(Object.entries(TEXT_FONTS))(
    'draws only titles and big figures in %s when it’s the title font',
    (id, name) => {
      apply({ title: id as keyof typeof TEXT_FONTS })
      const at = page(SAMPLE)
      for (const selector of [...TITLES, '.font-heading']) expect(family(at(selector)), selector).toBe(name)
      for (const selector of ['p', '.page-name']) expect(family(at(selector)), selector).toBe('Inter Variable')
    },
  )

  it.each(Object.entries(TEXT_FONTS))('draws only the page names in %s when it’s the nav’s font', (id, name) => {
    apply({ nav: id as keyof typeof TEXT_FONTS })
    const at = page(SAMPLE)
    expect(family(at('.page-name'))).toBe(name)
    for (const selector of [...TITLES, 'p']) expect(family(at(selector)), selector).toBe('Inter Variable')
  })

  it('draws the page names in Inter over another text font', () => {
    apply({ text: 'figtree', nav: 'inter' })
    const at = page(SAMPLE)
    expect([family(at('.page-name')), family(at('p'))]).toEqual(['Inter Variable', 'Figtree Variable'])
  })

  // What a build from before the nav had a font of its own stored for the first paint.
  it('draws the page names in the text font when nothing says which font they take', () => {
    root.setAttribute('data-text-font', 'figtree')
    expect(family(page(SAMPLE)('.page-name'))).toBe('Figtree Variable')
  })

  it.each(TITLE_WEIGHTS)('sets titles and big figures at %i, and nothing else', titleWeight => {
    apply({ titleWeight })
    const at = page(SAMPLE)
    for (const selector of TITLES) expect(at(selector).fontWeight, selector).toBe(String(titleWeight))
    for (const selector of ['p', '.page-name']) expect(at(selector).fontWeight, selector).toBe('400')
  })

  it.each(NAV_WEIGHTS)('sets the page names at %i, and nothing else', navWeight => {
    apply({ navWeight })
    const at = page(SAMPLE)
    expect(at('.page-name').fontWeight).toBe(String(navWeight))
    for (const selector of [...TITLES, 'p']) expect(at(selector).fontWeight, selector).toBe('400')
  })

  it.each(Object.entries(CODE_FONTS))('draws code in %s', (id, name) => {
    apply({ code: id as keyof typeof CODE_FONTS })
    expect(family(page(SAMPLE)('code'))).toBe(name)
  })

  // JetBrains Mono joins `!=` and `->` into one sign each, in what people read letter by letter.
  it('draws code without ligatures', () => {
    const features = () => page(SAMPLE)('code').getPropertyValue('font-feature-settings')
    apply({ code: 'jetbrains-mono' })
    expect(features()).toBe('"calt" 0, "liga" 0')
    apply()
    expect(features()).toBe('normal')
  })

  // Every letter a font lacks falls to Pug's, not to whatever the machine has.
  it('falls back to Pug’s fonts', () => {
    apply({ text: 'space-grotesk', code: 'jetbrains-mono' })
    const at = page(SAMPLE)
    expect(at('p').fontFamily).toContain('Inter Variable')
    expect(at('code').fontFamily).toContain('Geist Mono Variable')
  })
})

const LOUD: FontSpec = {
  text: 'rubik',
  title: 'bricolage-grotesque',
  titleWeight: 700,
  nav: 'space-grotesk',
  navWeight: 600,
  code: 'jetbrains-mono',
}

// The sign-in pages are Pug under any theme, and take none of its attributes with them.
it('keeps the sign-in pages in Pug’s fonts under a theme with its own', () => {
  apply(LOUD)
  const at = page(`<div class="auth-surface">${SAMPLE}</div>`)
  for (const selector of ['.auth-surface', 'h2', 'p', '.text-3xl', '.page-name']) {
    expect(family(at(selector)), selector).toBe('Inter Variable')
  }
  for (const selector of ['h2', '.page-name']) expect(at(selector).fontWeight, selector).toBe('400')
  expect(family(at('code'))).toBe('Geist Mono Variable')
})

// Appearance draws a theme inside a page in another: each has to stay as its own file says, Pug's included.
it.each([
  [
    'a theme on Pug',
    {},
    LOUD,
    ['Rubik Variable', 'Bricolage Grotesque Variable', '700', 'Space Grotesk Variable', '600'],
  ],
  ['Pug in a theme', LOUD, {}, ['Inter Variable', 'Inter Variable', '400', 'Inter Variable', '400']],
] as const)('previews %s in its own fonts', (_, outside, inside, drawn) => {
  apply(outside)
  const at = page(`<div class="font-sans" ${attributes(inside)}>${SAMPLE}</div>`)
  const [title, name] = [at('h2'), at('.page-name')]
  expect([family(at('p')), family(title), title.fontWeight, family(name), name.fontWeight]).toEqual(drawn)
})
