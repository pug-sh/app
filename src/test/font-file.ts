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
