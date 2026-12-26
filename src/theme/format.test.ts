import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { speak } from '@/test/speak'
import { parseColor } from '../lib/color/parse'
import { authoringSchema, MAX_THEME_BYTES, type ParseResult, parseThemeObject, parseThemeText } from './format'

const minimal = { version: 1, name: 'Grape', variants: { dark: { colors: { background: '#1e1b2e' } } } }

describe('parseThemeObject', () => {
  it('reads a minimal theme', () => {
    const result = parseThemeObject(minimal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.issues).toEqual([])
    expect(result.family.contrast).toBe('standard')
    expect(result.family.variants.dark?.colors.background).toMatchObject({ alpha: 1 })
    expect(result.family.variants.dark?.data.adapt).toBe(true)
  })

  it('drops unknown keys with a warning and a suggestion', () => {
    const result = parseThemeObject({
      ...minimal,
      radius: '0.5rem',
      variants: { dark: { colors: { background: '#1e1b2e', foregrund: '#fff', 'font-sans': 'Inter' } } },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const messages = result.issues.map(i => `${i.rule} ${i.path}: ${i.message}`)
    expect(messages).toContain('V12 radius: Unknown key "radius" was ignored')
    expect(messages.some(m => m.includes('foregrund') && m.includes('did you mean "foreground"'))).toBe(true)
    expect(messages.some(m => m.includes('font-sans'))).toBe(true)
  })

  it('never copies an unknown key onto anything: __proto__ is just another unknown token', () => {
    const result = parseThemeText(
      '{"version":1,"name":"x","variants":{"light":{"colors":{"__proto__":"#fff","background":"#fff"}}}}',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.family.variants.light?.colors ?? {})).toEqual(['background'])
    expect(({} as Record<string, unknown>).background).toBeUndefined()
  })

  it('refuses a colour outside the grammar, naming where it is', () => {
    const result = parseThemeObject({ ...minimal, variants: { dark: { colors: { background: 'redd' } } } })
    expect(result).toEqual({
      ok: false,
      issues: [
        { severity: 'error', rule: 'V13', path: 'variants.dark.colors.background', message: '"redd" is not a colour' },
      ],
    })
  })

  // Contrast is measured against a surface as if it were solid, and other surfaces are derived from
  // its lightness, so a see-through one passes every check and renders unreadable.
  it('refuses a see-through surface or fill, naming where it is', () => {
    const result = parseThemeObject({
      ...minimal,
      variants: {
        dark: { colors: { background: '#1e1b2e', sidebar: '#ffffff08', primary: 'oklch(0.55 0.18 265 / 0.1)' } },
      },
    })
    expect(result.ok).toBe(false)
    expect(result.issues.map(i => `${i.severity} ${i.rule} ${i.path}`)).toEqual([
      'error V5 variants.dark.colors.primary',
      'error V5 variants.dark.colors.sidebar',
    ])
  })

  it('still takes a see-through line or ink', () => {
    const colors = {
      background: '#1e1b2e',
      border: 'oklch(0.68 0.022 265 / 0.22)',
      'muted-foreground': 'rgb(255 255 255 / 0.6)',
    }
    expect(parseThemeObject({ ...minimal, variants: { dark: { colors } } })).toMatchObject({ ok: true, issues: [] })
  })

  it('refuses a newer version and an oversized file', () => {
    expect(parseThemeObject({ ...minimal, version: 2 })).toMatchObject({
      ok: false,
      issues: [{ message: 'This theme needs a newer version of Pug' }],
    })
    expect(parseThemeText(' '.repeat(MAX_THEME_BYTES + 1))).toMatchObject({ ok: false })
  })

  it('needs at least one variant', () => {
    expect(parseThemeObject({ version: 1, name: 'x', variants: {} })).toMatchObject({ ok: false })
  })

  it('strips control and direction-override characters from metadata', () => {
    const result = parseThemeObject({ ...minimal, name: 'Pug\u202e (official)', author: 'a\u0007b' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.family.name).toBe('Pug (official)')
    expect(result.family.author).toBe('ab')
    expect(result.issues.filter(i => i.rule === 'V12')).toHaveLength(2)
  })

  // The shape asks the raw name for one character, but cleaning runs after it, and a zero-width space
  // survives cleaning and trimming both. Each of these installed blank: an unlabelled row, a nameless
  // swatch, "Installed " in a toast.
  it.each([
    ['spaces', '   '],
    ['a direction override', '\u202e'],
    ['controls, an override and a space', '\u0007\u202e '],
    ['a zero-width space', '\u200b'],
  ])('refuses a name of only %s', (_label, name) => {
    const result = parseThemeObject({ ...minimal, name })
    expect(result.ok).toBe(false)
    expect(result.issues).toContainEqual(expect.objectContaining({ severity: 'error', rule: 'V13', path: 'name' }))
  })

  it('trims the space around a name', () => {
    const result = parseThemeObject({ ...minimal, name: '  Nord  ' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.family.name).toBe('Nord')
  })

  // A theme's keys and values come back inside its own issue messages, which the install report
  // renders, so the cleaning that keeps a direction override out of a name keeps it out of those too.
  it('keeps control and direction-override characters out of its own messages', () => {
    const result = parseThemeObject({ ...minimal, 'x\u202eevil': 1 })
    expect(result.issues).toHaveLength(1)
    for (const issue of result.issues) {
      expect(issue.path).not.toMatch(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/)
      expect(issue.message).not.toMatch(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/)
    }
  })

  // Both are reserved or meaningless today, and both used to vanish without a word.
  it("warns that seeds and a data colour's alpha are ignored", () => {
    const result = parseThemeObject({
      ...minimal,
      seeds: { primary: '#ff0000' },
      variants: {
        dark: { colors: { background: '#1e1b2e' }, data: { categorical: ['#ff000080', '#00ff00', '#0000ff'] } },
      },
    })
    expect(result.ok).toBe(true)
    expect(result.issues.map(i => `${i.severity} ${i.rule} ${i.path}`)).toEqual([
      'warning V12 seeds',
      'warning V12 variants.dark.data.categorical.0',
    ])
  })

  it('keys event colours by their canonical kind', () => {
    const result = parseThemeObject({ ...minimal, variants: { dark: { data: { events: { pageView: '#8be9fd' } } } } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.family.variants.dark?.data.events ?? {})).toEqual(['page_view'])
  })

  // Three ways an event key used to vanish without the warning every other ignored key gets. Text, not an
  // object literal: only JSON.parse makes "__proto__" an ordinary key.
  it('warns about event keys it ignores', () => {
    const result = parseThemeText(
      '{"version":1,"name":"Grape","variants":{"dark":{"data":{"events":' +
        '{"__proto__":"#ff0000","---":"#00ff00","page_view":"#111111","pageView":"#222222","constructor":"#333333"}}}}}',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const messages = result.issues.map(i => `${i.rule} ${i.path}: ${i.message}`)
    expect(messages).toContain(
      'V12 variants.dark.data.events.__proto__: "__proto__" can’t name an event, so it was ignored',
    )
    expect(messages).toContain('V12 variants.dark.data.events.---: "---" names no event, so it was ignored')
    expect(messages).toContain(
      'V12 variants.dark.data.events.pageView: "pageView" is the same event as "page_view", so it was ignored',
    )
    const events = result.family.variants.dark?.data.events ?? {}
    expect(Object.keys(events).sort()).toEqual(['constructor', 'page_view'])
    expect(events.page_view).toEqual(parseColor('#111111'))
  })
})

describe('authoringSchema', () => {
  it('exports a strict JSON Schema that lists every token for autocomplete', () => {
    const schema = JSON.stringify(z.toJSONSchema(authoringSchema))
    expect(schema).toContain('"sidebar-accent-foreground"')
    expect(schema).toContain('"failure"')
    expect(schema).toContain('"additionalProperties":false')
  })

  it('offers metadata to editors, and no longer the top-level author and description', () => {
    const schema = z.toJSONSchema(authoringSchema) as {
      properties: Record<string, { properties?: Record<string, unknown> } | undefined>
    }
    expect(Object.keys(schema.properties.metadata?.properties ?? {})).toEqual([
      'author',
      'description',
      'created',
      'release',
    ])
    expect(schema.properties.author).toBeUndefined()
    expect(schema.properties.description).toBeUndefined()
  })
})

describe('metadata', () => {
  const withMetadata = (metadata: unknown, rest: Record<string, unknown> = {}) =>
    parseThemeObject({ ...minimal, ...rest, metadata })
  const familyOf = (result: ParseResult) => {
    if (!result.ok) throw new Error('refused')
    return result.family
  }
  const messages = (result: ParseResult) => result.issues.map(i => `${i.rule} ${i.path}: ${i.message}`)

  it('reads author, description, created and release', () => {
    const result = withMetadata({
      author: 'Pug',
      description: 'Warm linen paper.',
      created: '2026-10-13',
      release: '1.0.0',
    })
    expect(result.issues).toEqual([])
    expect(familyOf(result)).toMatchObject({
      author: 'Pug',
      description: 'Warm linen paper.',
      created: '2026-10-13',
      release: '1.0.0',
    })
  })

  it('still reads a top-level author and description, silently', () => {
    const result = parseThemeObject({ ...minimal, author: 'Pug', description: 'The old place.' })
    expect(result.issues).toEqual([])
    expect(familyOf(result)).toMatchObject({ author: 'Pug', description: 'The old place.' })
  })

  it('prefers metadata over the top level', () => {
    const family = familyOf(withMetadata({ author: 'New' }, { author: 'Old', description: 'Kept' }))
    expect(family).toMatchObject({ author: 'New', description: 'Kept' })
  })

  // The family is hashed for "already installed", so a file without the new keys must parse as before.
  it('parses a file without metadata to exactly the family it did before', () => {
    expect(Object.keys(familyOf(parseThemeObject(minimal)))).toEqual(['name', 'contrast', 'variants'])
  })

  it('still refuses a top-level author over 64 characters, as it always did', () => {
    expect(parseThemeObject({ ...minimal, author: 'a'.repeat(65) }).ok).toBe(false)
  })

  it.each([
    [{ created: '2026-02-30' }, 'V12 metadata.created: "2026-02-30" isn’t a day written YYYY-MM-DD, so it was ignored'],
    [{ created: 20261013 }, 'V12 metadata.created: "created" must be text, so it was ignored'],
    [
      { release: '01.0.0' },
      'V12 metadata.release: "01.0.0" isn’t a release written MAJOR.MINOR.PATCH, so it was ignored',
    ],
    [{ author: 'a'.repeat(65) }, 'V12 metadata.author: "author" is limited to 64 characters, so it was ignored'],
    [
      { description: 'd'.repeat(281) },
      'V12 metadata.description: "description" is limited to 280 characters, so it was ignored',
    ],
    [{ licence: 'CC0' }, 'V12 metadata.licence: Unknown key "licence" was ignored'],
    ['Pug', 'V12 metadata: "metadata" must be an object, so it was ignored'],
  ])('warns about %j, drops it, and loads the theme', (metadata, message) => {
    const result = withMetadata(metadata)
    expect(messages(result)).toEqual([message])
    const family = familyOf(result)
    expect([family.author, family.description, family.created, family.release]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('strips control and direction-override characters inside metadata too', () => {
    const bell = String.fromCharCode(7)
    const result = withMetadata({ author: `a${bell}b` })
    expect(familyOf(result).author).toBe('ab')
    expect(messages(result)).toEqual(['V12 metadata.author: Control and direction-override characters were removed'])
  })
})

describe('mode blocks', () => {
  const file = (modes: unknown, extra: object = {}) => ({
    version: 1,
    name: 'Tuned',
    ...extra,
    variants: { light: { colors: { background: '#f3eee4' }, modes } },
  })
  const parsed = (modes: unknown, extra?: object) => {
    const result = parseThemeObject(file(modes, extra))
    if (!result.ok) throw new Error(JSON.stringify(result.issues))
    return result
  }
  const refused = (modes: unknown) => {
    const result = parseThemeObject(file(modes))
    if (result.ok) throw new Error('it parsed')
    return result.issues
  }

  it('reads hand-tuning for each mode, in a variant’s shape', () => {
    const { family, issues } = parsed({
      'high-contrast': { colors: { primary: '#223344' } },
      colourblind: { data: { groups: { failure: '#d55e00' } } },
    })
    expect(issues).toEqual([])
    const modes = family.variants.light?.modes
    expect(modes?.['high-contrast']?.colors.primary).toEqual(parseColor('#223344'))
    expect(modes?.colourblind?.data.groups.failure).toEqual(parseColor('#d55e00'))
  })

  // A block's merge would otherwise turn a variant's `adapt: false` back on.
  it('leaves a block’s adapt unset unless it says so', () => {
    const modes = parsed({ colourblind: { data: {} }, 'high-contrast': { data: { adapt: false } } }).family.variants
      .light?.modes
    expect(modes?.colourblind?.data.adapt).toBeUndefined()
    expect(modes?.['high-contrast']?.data.adapt).toBe(false)
  })

  // familyHash stringifies the family, and an installed theme's id is that hash.
  it('adds no modes key to a variant without any', () => {
    const { family } = parsed(undefined)
    expect(Object.keys(family.variants.light ?? {})).toEqual(['colors', 'data'])
  })

  it('warns about an unknown mode, and a key a block can’t hold', () => {
    const { issues } = parsed({ sepia: {}, colourblind: { modes: {} } })
    expect(issues.map(i => [i.rule, i.path])).toEqual([
      ['V12', 'variants.light.modes.sepia'],
      ['V12', 'variants.light.modes.colourblind.modes'],
    ])
  })

  it('refuses a bad colour inside a block, and says where', () => {
    expect(refused({ 'high-contrast': { colors: { primary: 'nope' } } })).toMatchObject([
      { rule: 'V13', path: 'variants.light.modes.high-contrast.colors.primary' },
    ])
  })

  it('refuses a see-through surface inside a block', () => {
    expect(refused({ colourblind: { colors: { card: 'oklch(0.9 0 0 / 0.5)' } } })).toMatchObject([{ rule: 'V5' }])
  })

  // From raw text: JSON.parse keeps this as an ordinary own key, and zod then drops it unseen.
  it('warns about a __proto__ event inside a block', () => {
    const result = parseThemeText(
      '{"version":1,"name":"T","variants":{"light":{"modes":{"colourblind":{"data":{"events":{"__proto__":"#123456"}}}}}}}',
    )
    expect(result.issues.map(i => i.path)).toEqual(['variants.light.modes.colourblind.data.events.__proto__'])
  })

  // Its standard and high-contrast versions are the same file, so there's nothing for this to tune.
  it('ignores a high-contrast block on a file already marked high contrast', () => {
    const { family, issues } = parsed({ 'high-contrast': { colors: { primary: '#223344' } } }, { contrast: 'high' })
    expect(issues).toMatchObject([{ rule: 'V12', path: 'variants.light.modes.high-contrast' }])
    expect(family.variants.light?.modes?.['high-contrast']).toBeUndefined()
  })

  it('offers modes to editors', () => {
    expect(authoringSchema.safeParse(file({ colourblind: { colors: { primary: '#223344' } } })).success).toBe(true)
    expect(authoringSchema.safeParse(file({ sepia: {} })).success).toBe(false)
  })
})

describe('style and bright', () => {
  const CATEGORICAL = ['#ca4800', '#096af7', '#8149f5']
  const file = (variant: object) => ({ version: 1, name: 'Vivid', variants: { light: variant } })
  const read = (variant: object) => {
    const result = parseThemeObject(file(variant))
    if (!result.ok) throw new Error(JSON.stringify(result.issues))
    return { variant: result.family.variants.light, issues: result.issues.map(i => `${i.rule} ${i.path}`) }
  }

  it('reads every setting', () => {
    const style = { page: 'full', tiles: 'card', stats: 'filled', line: 3, area: 0.42, bars: 0.45, icons: 1.25 }
    const { variant, issues } = read({ style })
    expect(issues).toEqual([])
    expect(variant?.style).toEqual(style)
  })

  it('takes the ends of each range', () => {
    const low = { line: 0.5, area: 0.05, bars: 0.1, icons: 1 }
    const high = { line: 4, area: 0.6, bars: 0.6, icons: 2 }
    expect(read({ style: low }).variant?.style).toEqual(low)
    expect(read({ style: high }).variant?.style).toEqual(high)
  })

  // One bad value costs the theme neither its colours nor its other settings.
  it.each([
    ['page', 'wide'],
    ['tiles', 1],
    ['stats', null],
    ['line', 9],
    ['line', 0.4],
    ['line', '3'],
    ['area', 0],
    ['bars', 0.61],
    ['bars', [0.3]],
    ['icons', 0.9],
    ['icons', 2.1],
    ['icons', 'thin'],
  ])('drops a %s of %j alone, with a warning', (key, value) => {
    const kept = key === 'line' ? { area: 0.3 } : { line: 3 }
    const { variant, issues } = read({ style: { ...kept, [key]: value } })
    expect(issues).toEqual([`V12 variants.light.style.${key}`])
    expect(variant?.style).toEqual(kept)
  })

  it('says what a setting can be', () => {
    const result = parseThemeObject(file({ style: { page: 'wide', stats: 'loud', line: 9, icons: 3 } }))
    expect(result.issues.map(i => i.message)).toEqual([
      '"page" must be full or inset, so it was ignored',
      '"stats" must be plain, lines or filled, so it was ignored',
      '"line" must be a number from 0.5 to 4, so it was ignored',
      '"icons" must be a number from 1 to 2, so it was ignored',
    ])
  })

  it('puts the comma of the language between the choices', () => {
    speak('zh')
    const { issues } = parseThemeObject(file({ style: { stats: 'loud' } }))
    expect(issues.map(i => i.message)).toEqual(['"stats" 必须是 plain、lines 或 filled，已忽略'])
  })

  it('suggests the setting a misspelt one was meant to be', () => {
    const result = parseThemeObject(file({ style: { pages: 'full' } }))
    expect(result.issues.map(i => i.message)).toEqual(['Unknown key "pages" was ignored (did you mean "page"?)'])
  })

  // Such a file always draws in high contrast, which keeps only these two.
  it('ignores the settings high contrast drops on a file marked high contrast', () => {
    const style = { page: 'full', tiles: 'card', stats: 'filled', line: 3, area: 0.42, bars: 0.45, icons: 1.25 }
    const result = parseThemeObject({ ...file({ style }), contrast: 'high' })
    if (!result.ok) throw new Error(JSON.stringify(result.issues))
    expect(result.family.variants.light?.style).toEqual({ page: 'full', line: 3 })
    expect(result.issues.map(i => `${i.rule} ${i.path}`)).toEqual(
      ['tiles', 'stats', 'area', 'bars', 'icons'].map(key => `V12 variants.light.style.${key}`),
    )
  })

  it.each([[[]], ['full'], [null]])('ignores a style of %j', style => {
    const { variant, issues } = read({ style })
    expect(issues).toEqual(['V12 variants.light.style'])
    expect(variant).not.toHaveProperty('style')
  })

  // familyHash stringifies the family, and an installed theme's id is that hash.
  it('adds no key to a variant that sets neither, or nothing usable', () => {
    const plain = read({ data: { categorical: CATEGORICAL } }).variant
    expect(Object.keys(plain ?? {})).toEqual(['colors', 'data'])
    expect(Object.keys(plain?.data ?? {})).toEqual(['groups', 'events', 'adapt', 'categorical'])
    expect(read({ style: {} }).variant).not.toHaveProperty('style')
    expect(read({ style: { page: 'wide' } }).variant).not.toHaveProperty('style')
  })

  it('reads a brighter colour for each chart colour', () => {
    const bright = ['#ff7a1f', '#2b7dff', '#9468ff']
    const { variant, issues } = read({ data: { categorical: CATEGORICAL, bright } })
    expect(issues).toEqual([])
    expect(variant?.data.bright).toEqual(bright.map(parseColor))
  })

  it.each([
    [{ categorical: CATEGORICAL, bright: ['#ff7a1f', '#2b7dff'] }, 'bright'],
    [{ categorical: CATEGORICAL, bright: ['#ff7a1f', 'nope', '#9468ff'] }, 'bright.1'],
    [{ categorical: CATEGORICAL, bright: ['#ff7a1f', 7, '#9468ff'] }, 'bright.1'],
    [{ categorical: CATEGORICAL, bright: '#ff7a1f' }, 'bright'],
    [{ bright: ['#ff7a1f', '#2b7dff', '#9468ff'] }, 'bright'],
  ])('ignores the whole list in %j, with one warning', (data, at) => {
    const { variant, issues } = read({ data })
    expect(issues).toEqual([`V12 variants.light.data.${at}`])
    expect(variant?.data).not.toHaveProperty('bright')
  })

  it('says a bright colour’s alpha is ignored, like any chart colour’s', () => {
    const { variant, issues } = read({
      data: { categorical: CATEGORICAL, bright: ['#ff7a1f80', '#2b7dff', '#9468ff'] },
    })
    expect(issues).toEqual(['V12 variants.light.data.bright.0'])
    expect(variant?.data.bright).toHaveLength(3)
  })

  // Both modes state their own rules for these, so a block that sets one is told it did nothing.
  it('takes neither in a mode block', () => {
    const block = { style: { page: 'full' }, data: { categorical: CATEGORICAL, bright: CATEGORICAL } }
    const { variant, issues } = read({ modes: { 'high-contrast': block } })
    expect(issues).toEqual([
      'V12 variants.light.modes.high-contrast.style',
      'V12 variants.light.modes.high-contrast.data.bright',
    ])
    expect(variant?.modes?.['high-contrast']?.data).not.toHaveProperty('bright')
  })

  it('offers both to editors', () => {
    const accepts = (variant: object) => authoringSchema.safeParse(file(variant)).success
    expect(accepts({ style: { page: 'full', line: 3 }, data: { categorical: CATEGORICAL, bright: CATEGORICAL } })).toBe(
      true,
    )
    expect(accepts({ style: { line: 0.5, icons: 1 } })).toBe(true)
    expect(accepts({ style: { page: 'wide' } })).toBe(false)
    expect(accepts({ style: { line: 9 } })).toBe(false)
    expect(accepts({ style: { line: 0.4 } })).toBe(false)
    expect(accepts({ style: { icons: 2.1 } })).toBe(false)
    expect(accepts({ modes: { colourblind: { style: { page: 'full' } } } })).toBe(false)
  })
})

describe('fonts', () => {
  const read = (file: object) => {
    const result = parseThemeObject({ ...minimal, ...file })
    if (!result.ok) throw new Error(JSON.stringify(result.issues))
    return { family: result.family, issues: result.issues.map(i => `${i.rule} ${i.path}: ${i.message}`) }
  }

  it('reads every one, for light and dark alike', () => {
    const titles = { title: 'bricolage-grotesque', titleWeight: 600 }
    const fonts = { text: 'figtree', ...titles, nav: 'source-serif-4', navWeight: 300, code: 'jetbrains-mono' }
    const { family, issues } = read({ fonts })
    expect(issues).toEqual([])
    expect(family.fonts).toEqual(fonts)
  })

  it('keeps only what a file names', () => {
    expect(read({ fonts: { title: 'rubik' } }).family.fonts).toEqual({ title: 'rubik' })
  })

  // Also in a font that stops at 300, which is drawn at its lightest (compileFonts).
  it.each(['source-serif-4', 'rubik'])('takes the lightest title, in %s', title => {
    const { family, issues } = read({ fonts: { title, titleWeight: 200 } })
    expect(issues).toEqual([])
    expect(family.fonts).toEqual({ title, titleWeight: 200 })
  })

  const TEXT = 'inter, figtree, manrope, rubik, space-grotesk, bricolage-grotesque or source-serif-4'
  it.each([
    [{ text: 'comic-sans' }, `V12 fonts.text: "text" must be ${TEXT}, so it was ignored`],
    [{ title: 'geist-mono' }, `V12 fonts.title: "title" must be ${TEXT}, so it was ignored`],
    [{ nav: 'geist-mono' }, `V12 fonts.nav: "nav" must be ${TEXT}, so it was ignored`],
    [{ text: 'constructor' }, `V12 fonts.text: "text" must be ${TEXT}, so it was ignored`],
    [{ code: 'inter' }, 'V12 fonts.code: "code" must be geist-mono or jetbrains-mono, so it was ignored'],
    [
      { titleWeight: 450 },
      'V12 fonts.titleWeight: "titleWeight" must be 200, 300, 400, 500, 600 or 700, so it was ignored',
    ],
    [
      { titleWeight: '600' },
      'V12 fonts.titleWeight: "titleWeight" must be 200, 300, 400, 500, 600 or 700, so it was ignored',
    ],
    [{ navWeight: 700 }, 'V12 fonts.navWeight: "navWeight" must be 300, 400, 500 or 600, so it was ignored'],
    [{ titel: 'rubik' }, 'V12 fonts.titel: Unknown key "titel" was ignored (did you mean "title"?)'],
    ['figtree', 'V12 fonts: "fonts" must be an object, so it was ignored'],
    [['figtree'], 'V12 fonts: "fonts" must be an object, so it was ignored'],
    [null, 'V12 fonts: "fonts" must be an object, so it was ignored'],
  ])('warns about %j, drops it, and loads the theme', (fonts, message) => {
    const { family, issues } = read({ fonts })
    expect(issues).toEqual([message])
    // familyHash stringifies the family, and an installed theme's id is that hash.
    expect(family).not.toHaveProperty('fonts')
  })

  it('drops a bad one and keeps the rest', () => {
    expect(read({ fonts: { text: 'figtree', titleWeight: 900 } }).family.fonts).toEqual({ text: 'figtree' })
  })

  it('is the theme’s, not a variant’s', () => {
    const { family, issues } = read({ variants: { dark: { ...minimal.variants.dark, fonts: { text: 'figtree' } } } })
    expect(issues).toEqual(['V12 variants.dark.fonts: Unknown key "fonts" was ignored'])
    expect(family).not.toHaveProperty('fonts')
  })

  it('is offered to editors, one by one', () => {
    const accepts = (fonts: unknown) => authoringSchema.safeParse({ ...minimal, fonts }).success
    expect(accepts({ text: 'figtree', title: 'source-serif-4', titleWeight: 700, code: 'geist-mono' })).toBe(true)
    expect(accepts({ text: 'geist-mono' })).toBe(false)
    expect(accepts({ titleWeight: 200 })).toBe(true)
    expect(accepts({ titleWeight: 100 })).toBe(false)
    expect(accepts({ titleWeight: 450 })).toBe(false)
    expect(accepts({ nav: 'source-serif-4', navWeight: 300 })).toBe(true)
    expect(accepts({ navWeight: 700 })).toBe(false)
    expect(accepts({ body: 'figtree' })).toBe(false)
    expect(JSON.stringify(z.toJSONSchema(authoringSchema))).toContain('"space-grotesk"')
  })
})
