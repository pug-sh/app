import { composite, contrast } from '../lib/color/contrast'
import { type Oklch, toHex } from '../lib/color/oklch'
import type { CompiledTheme } from './compile'
import { higherContrast } from './registry'
import { HEAT_STOPS } from './validate'

const WHITE = { l: 1, c: 0, h: 0, alpha: 1 }
const BLACK = { l: 0, c: 0, h: 0, alpha: 1 }

// Between a colour with dark text and one with light text neither of the two reads. So the theme's own goes towards
// black or white, only as far as the cell needs: one of those always has 4.5:1.
export const textOn = (cell: Oklch, inks: [Oklch, Oklch]) => {
  const end = higherContrast(WHITE, BLACK, cell)
  const own = higherContrast(...inks, end === WHITE ? BLACK : WHITE)
  for (let share = 0; share < 1; share += 0.1) {
    const ink = composite(end, own, share)
    if (contrast(ink, cell) >= 4.5) return ink
  }
  return end
}

/** The theme's seven heat colours as one smooth run, from the palest at 0 to the darkest at 100, with the text on each. */
export const heatShades = ({ tokens }: Pick<CompiledTheme, 'tokens'>) => {
  const steps = HEAT_STOPS.map(n => ({ cell: tokens[`heat-${n}`], ink: tokens[`heat-${n}-ink`] }))
  return Array.from({ length: 101 }, (_, i) => {
    const at = (i / 100) * (steps.length - 1)
    const [from, to] = [steps[Math.floor(at)], steps[Math.ceil(at)]]
    const cell = composite(to.cell, from.cell, at % 1)
    return { backgroundColor: toHex(cell), color: toHex(textOn(cell, [from.ink, to.ink])) }
  })
}
