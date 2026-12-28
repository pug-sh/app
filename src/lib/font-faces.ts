import { fetchDataUrl } from './data-url'

// The page's fonts, for a picture of a part of it (capture-chart.ts). An SVG drawn as an image sees none of the page's
// @font-face rules and loads nothing by address, so its text would fall back to the machine's own font, without an error.

const familiesIn = (list: string) => list.split(',').map(name => name.trim().replace(/^["']|["']$/g, ''))

// The letters in a node, under the list of fonts each is drawn in.
const lettersByFonts = (node: Element) => {
  const byFonts = new Map<string, Set<number>>()
  const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const { nodeValue, parentElement } = texts.currentNode
    if (!parentElement || !nodeValue?.trim()) continue
    const fonts = window.getComputedStyle(parentElement).fontFamily
    const letters = byFonts.get(fonts) ?? new Set()
    for (const letter of nodeValue) letters.add(letter.codePointAt(0) ?? 0)
    byFonts.set(fonts, letters)
  }
  return byFonts
}

const pageFontFaces = () =>
  Array.from(document.styleSheets).flatMap(sheet => {
    try {
      return Array.from(sheet.cssRules).filter(rule => rule instanceof CSSFontFaceRule)
    } catch {
      // Another site's, which an extension may add and no page may read.
      return []
    }
  })

// A font comes in several files, each with the letters it's for: `U+0-FF, U+131`.
const holdsAny = (range: string, letters: Set<number>) => {
  const spans = Array.from(range.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi), ([, first, last = first]) =>
    [first, last].map(code => Number.parseInt(code, 16)),
  )
  return spans.length === 0 || [...letters].some(code => spans.some(([first, last]) => code >= first && code <= last))
}

const files = new Map<string, Promise<string>>()
const fileAt = (url: string) => {
  const known = files.get(url)
  if (known) return known
  const file = fetchDataUrl(url)
  files.set(url, file)
  // The next picture asks for it again.
  file.catch(() => files.delete(url))
  return file
}

/** The page's @font-face rules that a node's text is drawn with, each holding its file. */
export const fontFacesFor = async (node: Element) => {
  const drawn = [...lettersByFonts(node)]
  const faces = await Promise.all(
    pageFontFaces().map(async ({ style, cssText, parentStyleSheet }) => {
      const [family] = familiesIn(style.getPropertyValue('font-family'))
      const range = style.getPropertyValue('unicode-range')
      // Any font listed, not only the first: a later one stands in for a letter the ones before it lack.
      const isDrawn = drawn.some(([fonts, letters]) => familiesIn(fonts).includes(family) && holdsAny(range, letters))
      const address = cssText.match(/url\(["']?([^"')]+)["']?\)/)
      if (!isDrawn || !address) return ''
      const [quoted, url] = address
      try {
        const file = await fileAt(new URL(url, parentStyleSheet?.href ?? document.baseURI).href)
        return cssText.replace(quoted, `url("${file}")`)
      } catch (error) {
        // Cosmetic: the text falls back to the next font listed.
        console.error('Failed to load a font for share card', error)
        return ''
      }
    }),
  )
  return faces.join('')
}

const LOAD_TIMEOUT_MS = 10_000

/** Waits for the font a canvas is about to write `text` in: it starts the download itself, but draws in the next one. */
export const loadCanvasFont = async (font: string, text: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_, reject) => {
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
    timer = setTimeout(() => reject(new Error(`Timed out: ${font}`)), LOAD_TIMEOUT_MS)
  })
  try {
    await Promise.race([document.fonts?.load(font, text), tooLong])
  } catch (error) {
    // Cosmetic: the canvas draws in the next font listed.
    console.error('Failed to load a font for share card', error)
  } finally {
    clearTimeout(timer)
  }
}
