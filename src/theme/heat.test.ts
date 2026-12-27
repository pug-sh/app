import { expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { fromHex, toHex } from '../lib/color/oklch'
import clay from './__fixtures__/clay.json'
import { BUILTINS } from './builtin'
import { compileOnce } from './compile'
import { parseThemeObject } from './format'
import { heatShades } from './heat'

const familyOf = (file: unknown) => {
  const parsed = parseThemeObject(file)
  if (!parsed.ok) throw new Error('the theme does not parse')
  return parsed.family
}

// In light its text turns between the last two of the seven. Pug's turns in the middle, and in dark not at all.
const LATE = {
  version: 1,
  name: 'Late',
  variants: { light: { colors: { 'heat-5': '#9aa6ec', 'heat-6': '#8a95df', 'heat-7': '#3f448a' } } },
}

const FAMILIES = [
  ['Pug', BUILTINS.pug],
  ['Clay', familyOf(clay)],
  ['a theme whose text turns late', familyOf(LATE)],
] as const

const MODES = [
  ['light', 'standard'],
  ['light', 'high'],
  ['dark', 'standard'],
  ['dark', 'high'],
] as const

it.each(FAMILIES.flatMap(([name, family]) => MODES.map(mode => [name, ...mode, family] as const)))(
  'the shades of %s in %s, %s contrast, are one smooth run whose text always reads',
  (_, polarity, level, family) => {
    const access = { contrast: level, vision: 'standard' } as const
    const theme = compileOnce({ id: 'test', builtin: false, family, polarity, access })
    const shades = heatShades(theme)
    const fills = shades.map(({ backgroundColor }) => fromHex(backgroundColor))
    const texts = shades.map(({ color }) => fromHex(color))
    const steps = (colors: typeof fills) => colors.slice(1).map(({ l }, i) => Math.abs(l - colors[i].l))

    expect([0, 50, 100].map(at => shades[at].backgroundColor)).toEqual(
      (['heat-1', 'heat-4', 'heat-7'] as const).map(token => toHex(theme.tokens[token])),
    )
    expect(Math.max(...steps(fills))).toBeLessThan(0.03)
    // A hex rounds the ratio by a hair.
    expect(Math.min(...texts.map((text, i) => contrast(text, fills[i])))).toBeGreaterThan(4.47)
    // From dark to light once at most, and no jump to black before it. Beside black even a hair counts as 0.1.
    expect(steps(texts).filter(step => step > 0.2).length).toBeLessThanOrEqual(1)
  },
)
