import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { create, type Font } from 'fontkit'

/** A file from the package a font ships in. */
export const fromFontPackage = (id: string, file: string) =>
  readFileSync(join(process.cwd(), 'node_modules/@fontsource-variable', id, file))

/** The font itself at one weight, by default the file with its plain letters and digits. */
export const fontAt = (id: string, wght = 400, subset = 'latin') =>
  (create(fromFontPackage(id, `files/${id}-${subset}-wght-normal.woff2`)) as Font).getVariation({ wght })
