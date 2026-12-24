import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { formatColor } from '../lib/color/parse'
import { BUILTINS } from './builtin'
import { compileVariant } from './compile'
import { FLOORS } from './floors'
import { parseThemeObject, type ThemeFile } from './format'
import { ACCESS_MODES, type AccessMode, type Polarity, STANDARD_ACCESS, SURFACES, type TokenName } from './tokens'
import { FILL_PAIRS, HEAT_STOPS, measureFloors, V2_PAIRS } from './validate'

const compileFile = (file: ThemeFile, polarity: Polarity, access = STANDARD_ACCESS) => {
  const parsed = parseThemeObject(file)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  return compileVariant({ id: 'test', builtin: false, family: parsed.family, polarity, access })
}

const rules = (file: ThemeFile, polarity: Polarity = 'light') => compileFile(file, polarity).report.map(i => i.rule)

const theme = (
  colors: Record<string, string>,
  extra: Partial<ThemeFile> = {},
  polarity: Polarity = 'light',
): ThemeFile => ({
  version: 1,
  name: 'test',
  ...extra,
  variants: { [polarity]: { colors } },
})

// Every ratio here treats its ground as a solid colour. That holds only for grounds the parser refuses
// to take see-through, so a ground a rule starts measuring against has to join SURFACES too.
it('measures only against grounds the parser keeps opaque', () => {
  const grounds: TokenName[] = [
    ...V2_PAIRS.flatMap(pair => pair.grounds).filter((ground): ground is TokenName => ground !== 'syntax'),
    ...FILL_PAIRS.map(([, fill]) => fill),
    'identity-surface',
    'heat-1',
    'heat-7',
    'map-sea',
  ]
  expect(grounds.filter(ground => !SURFACES.has(ground))).toEqual([])
})

describe.each(['light', 'dark'] as const)('Pug %s', polarity => {
  const compiled = compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity })

  it('passes every rule', () => {
    expect(compiled.report).toEqual([])
  })

  it('still produces the pinned floors', () => {
    expect(measureFloors({ tokens: compiled.tokens, data: compiled.data, polarity, contrast: 'standard' })).toEqual(
      FLOORS[polarity],
    )
  })
})

describe('each rule fires', () => {
  it.each([
    ['V1', theme({ background: '#ffffff' }, {}, 'dark'), 'dark'],
    ['V2', theme({ foreground: '#bbbbbb' }), 'light'],
    ['V3', theme({ primary: '#3fa34d', 'primary-foreground': '#ffffff' }), 'light'],
    ['V4', theme({ card: 'oklch(0.9 0.005 265)' }), 'light'],
    ['V5', theme({ input: 'oklch(0.876 0.006 265 / 0.5)' }), 'light'],
    ['V6', theme({ 'secondary-foreground': '#000000' }), 'light'],
    [
      'V7',
      { version: 1, name: 't', variants: { light: { data: { adapt: false, events: { page_view: '#f0f0f0' } } } } },
      'light',
    ],
    ['V8', { version: 1, name: 't', variants: { light: { data: { avatars: ['#202020'] } } } }, 'light'],
    ['V9', theme({ 'identity-ink': 'oklch(0.93 0.035 0)' }), 'light'],
    ['V10', theme({ 'heat-4-ink': '#8a95df' }), 'light'],
    ['V11', theme({ border: 'oklch(0.97 0 0)' }, { contrast: 'high' }), 'light'],
  ] as const)('%s', (rule, file, polarity) => {
    expect(rules(file as ThemeFile, polarity)).toContain(rule)
  })
})

// A coast nobody can see: the map's land is the card in light, and a step above it in dark.
describe('V4, the map’s sea', () => {
  const warned = (polarity: Polarity, sea: string, access = STANDARD_ACCESS) =>
    compileFile(theme({ 'map-sea': sea }, {}, polarity), polarity, access).report.map(i => [i.rule, i.path])

  it.each([
    ['light', 'oklch(0.985 0.01 10)', true],
    ['light', 'oklch(0.955 0.02 10)', false],
    ['dark', 'oklch(0.3 0.01 10)', true],
    ['dark', 'oklch(0.22 0.02 10)', false],
  ] as const)('on %s, warns that %s is lost against the land: %s', (polarity, sea, warns) => {
    expect(warned(polarity, sea)).toEqual(warns ? [['V4', 'map-sea']] : [])
  })
})

describe('V14', () => {
  const blind = ACCESS_MODES[2]
  const tuned = (block: object): ThemeFile => ({
    version: 1,
    name: 'test',
    variants: { light: { modes: { colourblind: block } } },
  })

  const v14 = (file: ThemeFile, access: AccessMode) =>
    compileFile(file, 'light', access).report.filter(i => i.rule === 'V14')
  const SAME = 'oklch(0.44 0.1 30)'
  const APART = 'oklch(0.8 0.1 250)'

  it('fires on good and bad text a colour deficiency can’t tell apart, and only in colourblind-safe', () => {
    const file = tuned({ colors: { positive: SAME, negative: SAME, caution: APART } })
    expect(v14(file, blind).map(i => i.path)).toEqual(['positive'])
    expect(v14(file, STANDARD_ACCESS)).toEqual([])
  })

  it('fires on warning text a colour deficiency can’t tell from bad, and only in colourblind-safe', () => {
    const file = tuned({ colors: { positive: APART, negative: SAME, caution: SAME } })
    expect(v14(file, blind).map(i => i.path)).toEqual(['caution'])
    expect(v14(file, STANDARD_ACCESS)).toEqual([])
  })

  it('fires on failure and success events too close together', () => {
    const file = tuned({ data: { groups: { failure: '#0072b2', success: '#0072b2' } } })
    const { report } = compileFile(file, 'light', blind)
    expect(report.map(i => [i.rule, i.path])).toContainEqual(['V14', 'data'])
  })

  // A pair either side of the line, so a moved threshold shows: same hue and chroma, lightness apart by the gap.
  it.each([
    [0.06, false],
    [0.04, true],
  ])('at %s of lightness between good and bad, warns: %s', (gap, warns) => {
    const color = (l: number) => `oklch(${l} 0 0)`
    const file = tuned({ colors: { positive: color(0.4), negative: color(0.4 + gap) } })
    expect(v14(file, blind).some(i => i.path === 'positive')).toBe(warns)
  })
})

// Generalisation: a theme that sets only a canvas (and maybe a primary) gets a coherent result on any
// plausible canvas: dark from 0.12 to Nord-light 0.36, light from 0.9 to white. In every mode, so no theme
// that passes today can come out broken in one.
describe.each(ACCESS_MODES)('partial themes across canvases, $contrast contrast, $vision vision', access => {
  const grids: Record<Polarity, number[]> = {
    dark: [0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36],
    light: [0.9, 0.925, 0.95, 0.975, 1],
  }
  const cases = (['light', 'dark'] as const).flatMap(polarity =>
    grids[polarity].flatMap(l =>
      [0, 60, 120, 180, 240, 300].flatMap(h =>
        [0, 0.02, 0.04].flatMap(c =>
          [undefined, `oklch(0.55 0.18 ${h})`].map(primary => ({ polarity, l, h, c, primary })),
        ),
      ),
    ),
  )

  it(`has zero warnings, and a heatmap that stands out more at each stop, for all ${cases.length} combinations`, () => {
    const failures = cases.flatMap(({ polarity, l, h, c, primary }) => {
      const colors: Record<string, string> = { background: formatColor({ l, c, h, alpha: 1 }) }
      if (primary) colors.primary = primary
      const { tokens, report } = compileFile(theme(colors, {}, polarity), polarity, access)
      const heat = HEAT_STOPS.map(n => contrast(tokens[`heat-${n}`], tokens.background))
      const flat = HEAT_STOPS.filter((_, i) => i > 0 && heat[i] <= heat[i - 1]).map(n => `heat-${n} stands out no more`)
      return [...report.map(i => i.message), ...flat].map(m => `${polarity} ${colors.background}: ${m}`)
    })
    expect(failures).toEqual([])
  }, 30_000)
})

// High contrast is meant to ask for more than standard everywhere. Its own level for data colours
// is 3:1, below what standard asks on Pug's canvases (3.7:1 light), so it has to take the higher.
it('never checks a high-contrast theme more leniently than a standard one', () => {
  // Greys at about 3.4:1 on white: past 3:1, short of standard's 3.7:1.
  const greys = { categorical: ['#8a8a8a', '#898989', '#8b8b8b'] }
  const file = (contrast: 'standard' | 'high'): ThemeFile => ({
    version: 1,
    name: 'test',
    contrast,
    variants: { light: { colors: { background: '#ffffff' }, data: greys } },
  })
  expect(rules(file('standard'))).toContain('V7')
  expect(rules(file('high'))).toContain('V7')
})

// The sweep proves good themes pass and the per-rule cases sit far from any floor, so neither notices a
// moved threshold. These sit just either side of one.
describe('rule boundaries', () => {
  const issuesFor = (file: ThemeFile, polarity: Polarity = 'light') => compileFile(file, polarity).report

  it.each([
    ['light', 0.51, false],
    ['light', 0.49, true],
    ['dark', 0.49, false],
    ['dark', 0.51, true],
  ] as const)('V1: a %s variant on a canvas at L %s is refused: %s', (polarity, l, refused) => {
    const report = issuesFor(theme({ background: `oklch(${l} 0 0)` }, {}, polarity), polarity)
    expect(report.some(i => i.rule === 'V1')).toBe(refused)
  })

  // Body ink on white at about 7.1:1 and 6.9:1, either side of the 7:1 floor. The card is pinned white
  // too: derived, it sits a step below the canvas.
  it.each([
    ['#585858', false],
    ['#5a5a5a', true],
  ])('V2: body ink %s on white warns: %s', (ink, warns) => {
    const report = issuesFor(theme({ background: '#ffffff', card: '#ffffff', foreground: ink }))
    expect(report.some(i => i.rule === 'V2' && i.path === 'foreground')).toBe(warns)
  })

  // White on grey fills either side of 4.5:1, and of 7:1 for high contrast.
  it.each([
    ['#757575', 'standard', false],
    ['#777777', 'standard', true],
    ['#585858', 'high', false],
    ['#5a5a5a', 'high', true],
  ] as const)('V3: white text on %s (%s) warns: %s', (fill, contrast, warns) => {
    const report = issuesFor(theme({ primary: fill, 'primary-foreground': '#ffffff' }, { contrast }))
    expect(report.some(i => i.rule === 'V3' && i.path === 'primary-foreground')).toBe(warns)
  })

  // White on #777777 is about 4.48:1: past the standard floor, short of high contrast's 4.5.
  it.each([
    ['standard', []],
    ['high', ['heat-5-ink']],
  ] as const)('V10: white text on a #777777 cell (%s) warns at %j', (contrast, paths) => {
    const report = issuesFor(theme({ 'heat-5': '#777777', 'heat-5-ink': '#ffffff' }, { contrast }))
    expect(report.filter(i => i.rule === 'V10').map(i => i.path)).toEqual(paths)
  })
})

// Three greys pair with the brighter list, dark enough that only the list under test can warn.
describe('brighter chart colours and stronger bars', () => {
  const file = (data: object, style: object = {}, colors: Record<string, string> = {}): ThemeFile => ({
    version: 1,
    name: 'test',
    variants: {
      light: {
        colors: { background: '#ffffff', card: '#ffffff', ...colors },
        data: { categorical: ['#333333', '#444444', '#555555'], ...data },
        style,
      },
    },
  })
  const at = (theme: ThemeFile, path: string) =>
    compileFile(theme, 'light')
      .report.filter(i => i.path === path)
      .map(i => i.rule)

  // #bebebe is about 1.86:1 on white, #c4c4c4 about 1.74:1.
  it.each([
    ['#bebebe', []],
    ['#c4c4c4', ['V7']],
  ])('V7: a chart drawn in %s on white warns: %j', (bright, warned) => {
    expect(at(file({ bright: [bright, '#777777', '#777777'] }), 'data.bright')).toEqual(warned)
  })

  it('V7: measures it on a card tile as well as the page', () => {
    const data = { bright: ['#bebebe', '#777777', '#777777'] }
    const colors = { background: '#ffffff', card: '#f2f2f2' }
    expect(at(file(data, {}, colors), 'data.bright')).toEqual([])
    expect(at(file(data, { tiles: 'card' }, colors), 'data.bright')).toEqual(['V7'])
  })

  // #555555 is 1.76:1 on this card. A list that repeats the text's colours is no different from none.
  it.each([
    ['no brighter list', {}, {}, []],
    ['a list too pale for the page', { categorical: ['#c4c4c4', '#444444', '#555555'] }, {}, []],
    ['no brighter list', {}, { tiles: 'card' }, ['V7']],
    ['the same list twice', { bright: ['#333333', '#444444', '#555555'] }, { tiles: 'card' }, ['V7']],
  ])('V7: with %s, a card that hides a chart colour warns only where tiles are cards', (_, data, style, warned) => {
    expect(at(file(data, style, { card: '#7b7b7b' }), 'style.tiles')).toEqual(warned)
  })

  // Pug's yellow is 1.74:1 on Pug's own page, so it's no fault of a theme that sets no list.
  it.each(['light', 'dark'] as const)('V7: blames no card for Pug’s own chart colours on %s', polarity => {
    for (const l of polarity === 'light' ? [0.88, 0.94, 1] : [0.12, 0.24, 0.36]) {
      const variant = { colors: { background: `oklch(${l} 0.01 265)` }, style: { tiles: 'card' as const } }
      expect(compileFile({ version: 1, name: 'test', variants: { [polarity]: variant } }, polarity).report).toEqual([])
    }
  })

  // Body ink of #333333 over bars of the same is about 4.6:1 at 0.48 and 4.4:1 at 0.5.
  it.each([
    [0.48, []],
    [0.5, ['V15']],
  ])('V15: text on bars at %s warns: %j', (bars, warned) => {
    const data = { categorical: ['#333333', '#333333', '#333333'] }
    expect(at(file(data, { bars }, { foreground: '#333333' }), 'style.bars')).toEqual(warned)
  })

  // Body ink this pale fails on any bar. A theme that leaves the bars alone hears of it from V2, not twice.
  it.each([
    [{}, []],
    [{ bars: 0.2 }, []],
    [{ bars: 0.21 }, ['V15']],
  ])('V15: with body ink too pale and a style of %j warns: %j', (style, warned) => {
    expect(at(file({}, style, { foreground: '#888888' }), 'style.bars')).toEqual(warned)
  })
})
