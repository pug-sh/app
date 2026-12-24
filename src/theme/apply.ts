import { paintKey } from './builtin'
import type { CompiledTheme } from './compile'
import { FONT_ATTRIBUTES, fontMarks } from './fonts'
import { TOKENS } from './tokens'

const mark = (root: HTMLElement, name: string, value: string | false | undefined) => {
  if (value) root.setAttribute(name, value)
  else root.removeAttribute(name)
}

// Puts a compiled theme on <html>: the .dark class every `dark:` variant keys on, the data-theme
// attribute the generated built-in blocks select, data-contrast for the sign-in pages, which stay Pug
// under any theme but follow the member's contrast, data-page and data-tiles for the `full-page:` and
// `card-tiles:` variants, the four that name a font or a weight other than Pug's, and, for an installed
// theme only, every token as an inline variable, which
// beats any stylesheet selector. Inline variables are cleared first, so a switch back to a built-in
// hands control back to the stylesheet, registry tokens the first-paint script set before React
// loaded included.
export const applyCompiledTheme = (theme: CompiledTheme, root: HTMLElement = document.documentElement) => {
  root.classList.toggle('dark', theme.polarity === 'dark')
  const key = theme.builtin ? paintKey(theme) : 'pug'
  mark(root, 'data-theme', key !== 'pug' && key)
  mark(root, 'data-contrast', theme.contrast === 'high' && 'high')
  mark(root, 'data-page', theme.style.page === 'inset' && 'inset')
  mark(root, 'data-tiles', theme.style.tiles === 'card' && 'card')
  const marks = fontMarks(theme.fonts)
  for (const name of FONT_ATTRIBUTES) mark(root, name, marks[name])
  for (const token of TOKENS) root.style.removeProperty(`--${token}`)
  if (!theme.builtin) {
    for (const [name, value] of Object.entries(theme.vars)) root.style.setProperty(name, value)
  }
}
