import type { createStore } from 'jotai'
import { compiledThemeAtom, installThemeAtom, selectThemeAtom } from '@/data/theme.atoms'
import type { FontSpec } from '@/theme/fonts'
import type { StyleSpec } from '@/theme/style'

/**
 * Orange, a blue that all but repeats chart-1, violet, sky, amber and a red, each with a brighter one to draw in. On
 * stat tiles: chart-1's blue, orange, violet, sky and amber, then the first again.
 */
export const VIVID = {
  colors: { background: '#fffbf5', foreground: '#10204f', 'chart-1': '#1067f8', negative: '#8f1220' },
  data: {
    categorical: ['#ca4800', '#096af7', '#8149f5', '#007ab6', '#a96300', '#cb0025'],
    bright: ['#ff7a1f', '#2b7dff', '#9468ff', '#17b1f7', '#f7a814', '#ff5166'],
  },
}

/** Installs a theme in this store and puts it on, so a component reads what the app compiles for it. */
export const wearTheme = (
  store: ReturnType<typeof createStore>,
  style: StyleSpec,
  variant: object = VIVID,
  fonts: FontSpec = {},
) => {
  const file = { version: 1, name: 'Vivid', fonts, variants: { light: { ...variant, style } } }
  const check = store.set(installThemeAtom, JSON.stringify(file))
  if (!check.ok) throw new Error(JSON.stringify(check.issues))
  store.set(selectThemeAtom, { polarity: 'light', id: check.theme.id })
  return store.get(compiledThemeAtom)
}
