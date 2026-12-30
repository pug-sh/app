import { arc as d3Arc } from 'd3-shape'
import { composite } from '@/lib/color/contrast'
import { fromHex, toHex } from '@/lib/color/oklch'
import { indexedColorIn } from '@/lib/event-colors'
import type { CompiledTheme } from '@/theme/compile'
import { textOn } from '@/theme/heat'
import { isSplit, type NestedPart, sharesBlockedReason } from '../nested-totals'
import { labelWidth, rootScale } from './helpers'

export type Slice = {
  part: NestedPart
  // What a click on it opens: the part itself, or the one it lies in.
  opens?: NestedPart
  startAngle: number
  endAngle: number
  innerRadius: number
  outerRadius: number
}

const FULL = 2 * Math.PI

// Shares of the radius: the hole, the line between the two rings, and the hole of a level that has only one.
const HOLE = 0.33
const RINGS_MEET = 0.6
const LONE_HOLE = 0.46

const GAP = 2

const path = d3Arc<Slice>()
  .cornerRadius(3)
  // The same gap at every radius, and less between slices that are hardly wider.
  .padRadius(100)
  .padAngle(({ startAngle, endAngle }) => Math.min(GAP / 100, (endAngle - startAngle) / 3))

export const slicePath = (slice: Slice) => path(slice) ?? undefined

export const holeRadius = (whole: NestedPart, radius: number) => radius * (whole.parts.some(isSplit) ? HOLE : LONE_HOLE)

/** A part's own parts as a ring, and theirs around it. One without any reaches through to the rim. */
export const layoutSunburst = (whole: NestedPart, radius: number) => {
  const angleOf = (part: NestedPart) => (part.total / whole.total) * FULL
  const innerRadius = holeRadius(whole, radius)
  const slices: Slice[] = []
  let angle = 0
  for (const part of whole.parts) {
    const opens = isSplit(part) ? part : undefined
    const around = opens && !sharesBlockedReason(part) ? part.parts : []
    const outerRadius = around.length > 0 ? radius * RINGS_MEET : radius
    const own = { part, opens, startAngle: angle, endAngle: angle + angleOf(part), innerRadius, outerRadius }
    slices.push(own)
    for (const each of around) {
      const endAngle = angle + angleOf(each)
      slices.push({
        part: each,
        opens,
        startAngle: angle,
        endAngle,
        innerRadius: outerRadius + GAP,
        outerRadius: radius,
      })
      angle = endAngle
    }
    angle = own.endAngle
  }
  return slices.filter(({ part }) => part.total > 0)
}

const LINE = 15

const isInside = (x: number, y: number, { startAngle, endAngle, innerRadius, outerRadius }: Slice) => {
  const radius = Math.hypot(x, y)
  if (radius < innerRadius + 3 || radius > outerRadius - 3) return false
  if (endAngle - startAngle > FULL - 0.01) return true
  const angle = (Math.atan2(x, -y) + FULL) % FULL
  return (angle - startAngle) * radius > 4 && (endAngle - angle) * radius > 4
}

// A name in two lines, broken after a space, a slash or a hyphen where the longer line is shortest.
const inTwoLines = (name: string) => {
  const words = name.split(/(?<=[^ /_-][ /_-]+)/)
  let best: { lines: string[]; width: number } | undefined
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join('').trim(), words.slice(i).join('').trim()]
    const width = Math.max(...lines.map(labelWidth))
    if (!best || width < best.width) best = { lines, width }
  }
  return best ? [best.lines] : []
}

// Where a label can stand between the middle of its slice, at 0, and an end, at 1 or -1. The nearest place comes first.
// Text is level, so a ring has the least room for it at the sides, and a wide slice has more further along.
const ALONG = [0, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(tenths => [tenths / 10, -tenths / 10])]

/** The fullest label that stays inside its slice, or none: the name with its share, or the name alone. */
export const sliceLabel = (slice: Slice, share: string) => {
  const line = LINE * rootScale()
  const { startAngle, endAngle, innerRadius, outerRadius, part } = slice
  // Most of a long tail has no room for a letter.
  if ((endAngle - startAngle) * outerRadius < line || outerRadius - innerRadius < line) return undefined
  const names = [[part.name], ...inTwoLines(part.name)]
  const labels = [
    ...names.map(name => ({ lines: [...name, share], hasShare: true })),
    ...names.map(lines => ({ lines, hasShare: false })),
  ].map(label => ({
    ...label,
    w: Math.max(...label.lines.map(labelWidth)) / 2,
    h: (label.lines.length * line) / 2 - 1,
  }))
  const radius = (innerRadius + outerRadius) / 2
  for (const along of ALONG) {
    const angle = (startAngle + endAngle + along * (endAngle - startAngle)) / 2
    const [x, y] = [radius * Math.sin(angle), -radius * Math.cos(angle)]
    const label = labels.find(({ w, h }) =>
      [-w, 0, w].every(dx => [-h, 0, h].every(dy => isInside(x + dx, y + dy, slice))),
    )
    if (label) return { x, y, line, lines: label.lines, hasShare: label.hasShare }
  }
}

/** How large a total is written in the hole, or undefined where even the smallest type would reach the rings. */
export const figureSizeIn = (hole: number, figure: string) => {
  const scale = rootScale()
  const smallest = 12 * scale
  const width = labelWidth(figure)
  // Its upper corners come closest to them.
  if (Math.hypot(width / 2 + 2, smallest * 0.7) > hole) return undefined
  return Math.max(smallest, Math.min(22 * scale, hole / 2, (hole * 1.5 * smallest) / width))
}

// Tailwind's w-48, which has room for an amount with its currency.
const CARD = 192
const BESIDE = 16

/**
 * The left edge of a slice's card, in a box without the room for one on either side of the pointer. It goes to the
 * roomier side and never past the box, where a tile would cut it off. In a wider box the card finds its own place.
 */
export const cardLeft = (x: number, width: number) => {
  const card = CARD * rootScale()
  if (width >= 2 * (card + BESIDE)) return undefined
  if (x < width / 2) return Math.min(x + BESIDE, Math.max(0, width - card))
  return Math.max(0, x - BESIDE - card)
}

const WHITE = fromHex('#ffffff')
const NEAR_BLACK = fromHex('#171717')

// How strong a part of the first breakdown is over the ground, and how much of that the parts in it keep, the largest
// the most.
const STRONGEST = 0.92
const KEPT = [0.82, 0.64, 0.48, 0.35, 0.26]
const PALEST = 0.18

type Theme = Pick<CompiledTheme, 'data' | 'tokens' | 'style'>

// After the last colour comes the first again, and so it does around a ring. A ring's last part would look like more of
// the first one in its colour, so it takes the next.
const colourPlace = (place: number, ringEnd: number, colours: number) =>
  place > 0 && place === ringEnd && place % colours === 0 ? place + 1 : place

/**
 * A part's fill and the text on it, within the part that is opened. The parts of a part are shades of its colour. A
 * second level looks the same before and after it is opened. One further down starts strong again, or all of it would
 * be too pale to tell apart.
 */
export const partShade = (
  { at, ringEnd, isOthers }: NestedPart,
  opened: NestedPart,
  { data, tokens, style }: Theme,
) => {
  const ground = style.tiles === 'card' ? tokens.card : tokens.background
  let colour = tokens.faint
  let strength = STRONGEST
  if (!isOthers) {
    colour = fromHex(indexedColorIn(data, colourPlace(at[0], ringEnd, data.categorical.length)).dot)
    for (const place of at.slice(Math.max(1, opened.at.length))) strength *= KEPT[Math.min(place, KEPT.length - 1)]
  }
  const fill = composite(colour, ground, Math.max(strength, PALEST))
  return { fill: toHex(fill), ink: toHex(textOn(fill, [NEAR_BLACK, WHITE])) }
}
