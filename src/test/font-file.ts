import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { create, type Font } from 'fontkit'

/** A file from the package a font ships in. */
export const fromFontPackage = (id: string, file: string) =>
  readFileSync(join(process.cwd(), 'node_modules/@fontsource-variable', id, file))

/** The stylesheet the page takes a font from, which isn't always its package's main one. */
export const fontStylesheet = (id: string) => {
  const shipped = readFileSync(join(process.cwd(), 'src/theme/generated/theme-fonts.css'), 'utf8')
  const named = shipped.match(new RegExp(`@import "@fontsource-variable/${id}(?:/([^"]+))?";`))
  if (!named) throw new Error(`the page has no ${id}`)
  return fromFontPackage(id, named[1] ?? 'index.css').toString()
}

/**
 * The font itself at one weight, by default the file with its plain letters and digits. A font whose letters are drawn
 * for their size is measured at `px`, as a browser draws it: the smallest type there is unless told, and its widest.
 */
export const fontAt = (id: string, { wght = 400, px = 12, subset = 'latin' } = {}) => {
  const file = fontStylesheet(id).match(new RegExp(`files/${id}-${subset}-\\w+-normal\\.woff2`))?.[0]
  if (!file) throw new Error(`${id} has no ${subset} file`)
  return (create(fromFontPackage(id, file)) as Font).getVariation({ wght, opsz: px })
}

/**
 * How wide a text is drawn at 12px in a font a theme can name. What that font lacks is drawn in Inter, the next on the
 * page, as Cyrillic often is. Chinese is left to the reader's own fonts, which draw each letter as wide as the type is high.
 */
export const widthsIn = (id: string) => {
  const cyrillic = fontStylesheet(id).includes(`${id}-cyrillic-`) ? id : 'inter'
  // The rupee and euro signs are in the second file.
  const files = [fontAt(id), fontAt(id, { subset: 'latin-ext' }), fontAt(cyrillic, { subset: 'cyrillic' })]
  const fileOf = (letter: string) => files.find(file => file.hasGlyphForCodePoint(letter.codePointAt(0) ?? 0))
  const known = new Map<string, number>()
  const draw = (text: string) => {
    // Letters of one file are drawn as one, some of them closer together than they are wide.
    const runs: { file: Font | undefined; letters: string[] }[] = []
    for (const letter of text) {
      const file = fileOf(letter)
      const last = runs.at(-1)
      if (last && last.file === file) last.letters.push(letter)
      else runs.push({ file, letters: [letter] })
    }
    return runs.reduce((all, { file, letters }) => {
      const width = file ? file.layout(letters.join('')).advanceWidth / file.unitsPerEm : letters.length
      return all + width * 12
    }, 0)
  }
  return (text: string) => {
    const width = known.get(text) ?? draw(text)
    known.set(text, width)
    return width
  }
}
