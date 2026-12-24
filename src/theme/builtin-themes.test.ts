import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatColor, parseColor } from '../lib/color/parse'
import frozen from './__fixtures__/pug-modes.json'
import tokens from './__fixtures__/tokens.json'
import { builtinThemesCss, themeFontsCss } from './css'
import { themeJsonSchema } from './schema'
import { type Polarity, TOKENS } from './tokens'

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')

const declaredIn = (css: string, selector: string) => {
  const body = css.split(`\n${selector} {\n`)[1]?.split('\n}')[0] ?? ''
  return Object.fromEntries([...body.matchAll(/ {2}--([a-z0-9-]+): ([^;]+);/g)].map(m => [m[1], m[2]]))
}

const frozenHighContrast = (polarity: Polarity) =>
  Object.fromEntries(
    Object.entries(frozen['high-contrast'][polarity].vars).map(([name, value]) => [name.slice(2), value]),
  )

describe('generated files', () => {
  it('builtin-themes.css is up to date: run `bun run generate:themes`', () => {
    expect(read('src/theme/generated/builtin-themes.css')).toBe(builtinThemesCss())
  })

  it('theme-fonts.css is up to date: run `bun run generate:themes`', () => {
    expect(read('src/theme/generated/theme-fonts.css')).toBe(themeFontsCss())
  })

  it('schemas/theme/v1.json is up to date: run `bun run generate:themes`', () => {
    expect(read('schemas/theme/v1.json')).toBe(themeJsonSchema())
  })
})

// End to end: the CSS the app ships declares exactly the pinned palette.
describe.each([
  ['light', ':root'],
  ['dark', ':root.dark'],
] as const)('the generated Pug %s block', (polarity, selector) => {
  const declared = declaredIn(builtinThemesCss(), selector)

  it('matches the pinned palette', () => {
    for (const [token, value] of Object.entries(tokens[polarity])) {
      const parsed = parseColor(value)
      expect(declared[token], token).toBe(parsed && formatColor(parsed))
    }
  })
})

describe.each([
  ['light', ':root[data-theme="pug-high-contrast"]'],
  ['dark', ':root.dark[data-theme="pug-high-contrast"]'],
] as const)('the generated high-contrast %s block', (polarity, selector) => {
  it('is today’s Pug High Contrast', () => {
    expect(declaredIn(builtinThemesCss(), selector)).toEqual(frozenHighContrast(polarity))
  })
})

it.each([
  ':root[data-theme="pug-colourblind"]',
  ':root.dark[data-theme="pug-colourblind"]',
  ':root[data-theme="pug-high-contrast-colourblind"]',
  ':root.dark[data-theme="pug-high-contrast-colourblind"]',
])('declares every token under %s', selector => {
  expect(Object.keys(declaredIn(builtinThemesCss(), selector))).toHaveLength(TOKENS.length)
})

// The sign-in pages reset every token to Pug whatever the root carries. Compared against the frozen
// fixture, not the preset, so a regenerate can't paper over a change.
describe.each([
  ['light', '.auth-surface', tokens.light],
  ['dark', '.dark .auth-surface', tokens.dark],
] as const)('the generated %s sign-in block', (_, selector, expected) => {
  const declared = declaredIn(builtinThemesCss(), selector)

  it('resets every token to Pug', () => {
    expect(Object.keys(declared)).toHaveLength(TOKENS.length)
    for (const [token, value] of Object.entries(expected)) {
      const parsed = parseColor(value)
      expect(declared[token], token).toBe(parsed && formatColor(parsed))
    }
  })
})

describe.each([
  ['light', ':root[data-contrast="high"] .auth-surface'],
  ['dark', ':root.dark[data-contrast="high"] .auth-surface'],
] as const)('the generated high-contrast %s sign-in block', (polarity, selector) => {
  it('resets every token to Pug High Contrast', () => {
    expect(declaredIn(builtinThemesCss(), selector)).toEqual(frozenHighContrast(polarity))
  })
})

// A token added to index.css's @theme inline without a registry entry would silently stay at Pug's
// value under every custom theme. This turns that into a failure.
it('registers every colour index.css exposes to Tailwind', () => {
  const css = read('src/index.css')
  const start = css.indexOf('@theme inline {')
  const theme = css.slice(start, css.indexOf('\n}', start))
  const mapped = [...theme.matchAll(/--color-[a-z0-9-]+: var\(--([a-z0-9-]+)\)/g)].map(m => m[1])
  expect(mapped.length).toBeGreaterThan(50)
  for (const token of mapped) expect(TOKENS, token).toContain(token)
})
