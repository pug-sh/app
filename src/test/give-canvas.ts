import { vi } from 'vitest'
import { TEXT_FONTS, type TextFont } from '@/theme/fonts'
import { widthsIn } from './font-file'

// happy-dom has no canvas, and without one a chart counts a text's letters instead of measuring it.

const fonts = new Map<string, (text: string) => number>()

/** How wide a browser draws a text at 12px, in a font that Pug ships. */
export const drawnWidth = (text: string, id: TextFont = 'inter') => {
  const widthOf = fonts.get(id) ?? widthsIn(id)
  fonts.set(id, widthOf)
  return widthOf(text)
}

const canvas = {
  font: '',
  /** How wide the stand-in draws each letter, while the page's font is on its way. */
  standIn: undefined as number | undefined,
  measureText(text: string) {
    const [, px = '12', family = ''] = /([\d.]+)px "?([^",]*)/.exec(this.font) ?? []
    const [id = 'inter'] = Object.entries(TEXT_FONTS).find(([, name]) => name === family) ?? []
    const width = this.standIn ? [...text].length * this.standIn : drawnWidth(text, id as TextFont)
    return { width: (width * Number(px)) / 12 }
  },
}

/**
 * Gives the page a canvas that measures in the first font it lists, from the file that Pug ships. A chart asks for its
 * canvas once, so this goes before each test of a file.
 */
export const giveCanvas = () => {
  canvas.standIn = undefined
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as never)
  return canvas
}
