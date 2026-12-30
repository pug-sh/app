import { describe, expect, it } from 'vitest'
import { contrast } from '@/lib/color/contrast'
import { fromHex } from '@/lib/color/oklch'
import { COUNTRIES, nested, REFUNDS } from '@/test/nested-answers'
import clay from '@/theme/__fixtures__/clay.json'
import { BUILTINS } from '@/theme/builtin'
import { compileOnce } from '@/theme/compile'
import { parseThemeObject } from '@/theme/format'
import { type NestedPart, nestedParts } from '../nested-totals'
import { labelWidth } from './helpers'
import { cardLeft, figureSizeIn, holeRadius, layoutSunburst, partShade, sliceLabel } from './sunburst-layout'

const FULL = 2 * Math.PI
const treeOf = (rows: typeof COUNTRIES) => nestedParts(rows, ['country', 'city', 'device']) as NestedPart
const whole = treeOf(COUNTRIES)

describe('the rings', () => {
  // From and to are thousandths of the circle.
  const drawn = (rows: typeof COUNTRIES) =>
    layoutSunburst(treeOf(rows), 100).map(({ part, opens, startAngle, endAngle, innerRadius, outerRadius }) => [
      part.name,
      opens?.name,
      ...[startAngle, endAngle].map(angle => Math.round((angle / FULL) * 1000)),
      innerRadius,
      outerRadius,
    ])

  it('are the parts and around them theirs, and a part without any reaches the rim', () => {
    expect(drawn(COUNTRIES)).toEqual([
      ['Italy', 'Italy', 0, 500, 33, 60],
      ['Naples', 'Italy', 0, 300, 62, 100],
      ['Verona', 'Italy', 300, 450, 62, 100],
      ['(others)', 'Italy', 450, 500, 62, 100],
      ['France', undefined, 500, 800, 33, 100],
      ['Norway', 'Norway', 800, 950, 33, 60],
      ['Bergen', 'Norway', 800, 950, 62, 100],
      ['(others)', undefined, 950, 1000, 33, 100],
    ])
  })

  it('keep a part whole that has a number below 0 in it, which still opens', () => {
    const [everything, italy, ...inItaly] = REFUNDS
    expect(drawn([{ ...everything, total: 130 }, italy, ...inItaly.slice(0, 2)])).toEqual([
      ['Italy', 'Italy', 0, 1000, 33, 100],
    ])
  })

  it('have no slice for a 0, and a wider hole where there is one ring', () => {
    const rows = [nested([], 4), nested(['Italy'], 4), nested(['Italy', ''], 4), nested(['France'], 0)]
    expect(drawn(rows)).toEqual([['Italy', undefined, 0, 1000, 46, 100]])
    expect([whole, treeOf(rows)].map(part => holeRadius(part, 100))).toEqual([33, 46])
  })
})

describe('the label of a slice', () => {
  // From the hole to the rim. Ten degrees are 23px wide in the middle of it, and most letters here 8px.
  const slice = (name: string, degrees: number) => ({
    part: { ...whole.parts[0], name },
    startAngle: 0,
    endAngle: (degrees / 360) * FULL,
    innerRadius: 66,
    outerRadius: 200,
  })
  it.each([
    ['Paid Search', 60, ['Paid Search', '25.0%']],
    ['Paid Search', 40, ['Paid', 'Search', '25.0%']],
    ['spring-sale', 40, ['spring-', 'sale', '25.0%']],
    ['Newsletters', 40, undefined],
    ['Email', 40, ['Email', '25.0%']],
    ['Email', 25, ['Email']],
    ['Email', 12, undefined],
  ])(
    'is the name with its share, the name alone or nothing, as there is room: %s in %i degrees',
    (name, degrees, lines) => {
      expect(sliceLabel(slice(name, degrees), '25.0%')?.lines).toEqual(lines)
    },
  )

  it('stands in the middle, or as near to that as a level name has room along the ring', () => {
    // The left half of an inner ring, whose middle is 54px wide.
    const left = { startAngle: FULL / 2, endAngle: FULL, innerRadius: 66, outerRadius: 120 }
    const degreesOf = (name: string) => {
      const label = sliceLabel({ ...left, part: { ...whole.parts[0], name } }, '25.0%')
      return label && Math.round((Math.atan2(label.x, -label.y) / FULL) * 360 + 360)
    }
    expect(['Spain', 'Germany', 'Netherlands'].map(degreesOf)).toEqual([270, 333, undefined])
  })

  it('stays inside its slice, whatever the names and sizes', () => {
    const names = ['Email', 'Paid Search', 'spring-sale', '/category/new-arrivals', 'a', 'Newsletters of the year']
    const rows = Array.from({ length: 24 }, (_, i) => {
      const total = 2 ** (8 - i / 3)
      const channel = `${names[i % names.length]} ${i}`
      const parts = [0.6, 0.3, 0.1].map((share, k) => nested([channel, `${names[(i + k) % 6]}`], total * share))
      return [nested([channel], total), ...parts]
    }).flat()
    const total = rows.filter(row => row.breakdownValues.length === 1).reduce((sum, row) => sum + row.total, 0)
    let labels = 0
    for (const each of layoutSunburst(treeOf([nested([], total), ...rows]), 200)) {
      const label = sliceLabel(each, '12.3%')
      if (!label) continue
      labels++
      const halfWidth = Math.max(...label.lines.map(labelWidth)) / 2
      const halfHeight = (label.lines.length * label.line) / 2 - 1
      for (const [x, y] of [-1, 1].flatMap(dx => [-1, 1].map(dy => [dx * halfWidth, dy * halfHeight]))) {
        const at = [label.x + x, label.y + y]
        const angle = (Math.atan2(at[0], -at[1]) + FULL) % FULL
        expect(Math.hypot(...at)).toBeGreaterThan(each.innerRadius)
        expect(Math.hypot(...at)).toBeLessThan(each.outerRadius)
        expect(angle).toBeGreaterThan(each.startAngle)
        expect(angle).toBeLessThan(each.endAngle)
      }
    }
    expect(labels).toBeGreaterThan(5)
  })
})

describe('the total in the hole', () => {
  it.each([
    ['1', 66, 22],
    ['1', 30, 15],
    ['90.1K', 22, 12],
    ['$90.1K', 22, undefined],
    ['90,1 тыс.', 22, undefined],
    ['90,1 тыс.', 36, 12],
  ])('writes %s in a hole of %ipx at %s', (figure, hole, size) => {
    const drawn = figureSizeIn(hole, figure)
    expect(drawn && Math.floor(drawn)).toBe(size)
  })

  it('never reaches the rings', () => {
    for (const figure of ['7', '90.1K', '$90.1K', '90,1 тыс. $']) {
      for (let hole = 15; hole <= 95; hole++) {
        const size = figureSizeIn(hole, figure)
        const corner = size && Math.hypot((labelWidth(figure) * size) / 12 / 2, size * 0.7)
        expect(corner ?? 0, `${figure} in ${hole}`).toBeLessThan(hole)
      }
    }
  })
})

describe('the card', () => {
  it.each([
    [20, 310, 36],
    [150, 310, 118],
    [160, 310, 0],
    [290, 310, 82],
    [60, 233, 41],
    [200, 233, 0],
    [100, 150, 0],
  ])('for a pointer at %i of %i starts at %i, inside its box', (x, width, left) => {
    expect(cardLeft(x, width)).toBe(left)
    expect(left + Math.min(192, width)).toBeLessThanOrEqual(width)
  })

  it('is beside the pointer wherever a box has the room for that', () => {
    expect([415, 416].map(width => cardLeft(208, width))).toEqual([0, undefined])
  })
})

describe('the shades', () => {
  const familyOf = (file: unknown) => {
    const parsed = parseThemeObject(file)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
    return parsed.family
  }
  const onGround = (colors: object, style: object) =>
    familyOf({ version: 1, name: 'Cards', variants: { light: { colors, style } } })
  const compiled = (family: ReturnType<typeof familyOf>, polarity: 'light' | 'dark' = 'light', more: object = {}) =>
    compileOnce({
      id: 'test',
      builtin: false,
      family,
      polarity,
      access: { contrast: 'standard', vision: 'standard', ...more },
    })
  const at = (...places: number[]) => ({ ...whole, at: places })
  const others = { ...whole, at: [3], isOthers: true }

  const EVERY_MODE = (['light', 'dark'] as const).flatMap(polarity =>
    (['standard', 'high'] as const).flatMap(contrast =>
      (['standard', 'colourblind'] as const).map(vision => ({ polarity, contrast, vision })),
    ),
  )
  it.each(
    [BUILTINS.pug, familyOf(clay)].flatMap(family => EVERY_MODE.map(mode => ({ name: family.name, family, ...mode }))),
  )('carry their text in $name, $polarity, $contrast contrast, $vision vision', ({ family, polarity, ...access }) => {
    const theme = compiled(family, polarity, access)
    const parts = Array.from({ length: 24 }, (_, i) => [at(i), ...[0, 1, 2, 3, 4, 5].map(k => at(i, k))]).flat()
    for (const part of [...parts, others]) {
      const { fill, ink } = partShade(part, whole, theme)
      // A hex rounds the ratio by a hair.
      expect(contrast(fromHex(ink), fromHex(fill)), `${part.at} ${fill} ${ink}`).toBeGreaterThan(4.47)
    }
  })

  const theme = compiled(BUILTINS.pug)
  const lightness = (part: NestedPart, opened: NestedPart) => fromHex(partShade(part, opened, theme).fill).l

  it('get paler from the largest part on, and are the same before a part is opened and after', () => {
    const places = [0, 1, 2, 3, 4]
    const shades = [at(0), ...places.map(k => at(0, k))].map(part => lightness(part, whole))
    expect(shades).toEqual([...shades].sort((a, b) => a - b))
    expect(new Set(shades).size).toBe(6)
    for (const k of places) expect(partShade(at(0, k), at(0), theme)).toEqual(partShade(at(0, k), whole, theme))
  })

  it('start again below, or a third level would be too pale to tell apart', () => {
    expect(lightness(at(0, 2, 0), at(0, 2))).toBeCloseTo(lightness(at(0, 0), at(0)), 5)
    expect(lightness(at(0, 2, 0), at(0))).toBeGreaterThan(lightness(at(0, 2, 0), at(0, 2)))
    // Around the second level it is paler, and still no part of the ground.
    expect(lightness(at(0, 9, 9), at(0))).toBeLessThan(0.95)
  })

  it('never end a ring in the colour that it starts in', () => {
    const fillsOf = (count: number, ...more: typeof COUNTRIES) => {
      const parts = Array.from({ length: count }, (_, i) => nested([`part ${i}`], 1))
      const ring = treeOf([nested([], count), ...parts, ...more])
      return ring.parts.map(part => partShade(part, ring, theme).fill)
    }
    for (let count = 2; count <= 25; count++) {
      const fills = fillsOf(count)
      const twins = fills.filter((fill, i) => fill === fills[(i + 1) % count])
      expect(twins, `${count} parts`).toEqual([])
    }
    // A part without a share isn't drawn. The rest is, between the two.
    const [first, sixth] = [0, 5]
    const [withNothing, withRest] = [fillsOf(6, nested(['none'], 0)), fillsOf(6, nested(['$others'], 1, true))]
    expect([withNothing[sixth] === withNothing[first], withRest[sixth] === withRest[first]]).toEqual([false, true])
  })

  it('are one grey for the rest, whatever it is the rest of', () => {
    const chroma = (part: NestedPart) => fromHex(partShade(part, whole, theme).fill).c
    const rests = [[0], [0, 5], [1, 2, 4]].map(places => partShade({ ...others, at: places }, whole, theme).fill)
    expect(new Set(rests).size).toBe(1)
    expect(chroma({ ...others, at: [0] })).toBeLessThan(0.03)
    expect(chroma(at(0))).toBeGreaterThan(0.1)
  })

  it("stand on what they are drawn on, which is a card's colour where a theme's tiles are cards", () => {
    const onCard = compiled(onGround({ background: '#ffffff', card: '#d5e4ff' }, { tiles: 'card' }))
    const onPage = compiled(onGround({ background: '#d5e4ff', card: '#ffffff' }, {}))
    expect(partShade(at(0, 4), whole, onCard)).toEqual(partShade(at(0, 4), whole, onPage))
  })
})
