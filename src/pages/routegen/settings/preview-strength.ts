import { useAtomValue } from 'jotai'
import { pixelRatioAtom } from '@/data/theme.atoms'
import { type CompiledStyle, onScreen, TODAYS_LINE } from '@/theme/style'

/**
 * How strong a preview's chart is. It draws the app's line of 2 at 1.5, and a fill that doesn't fade out, so a theme's
 * own strength is taken down to match. The line is the one this screen would draw in the app.
 */
export const usePreviewStrength = (style: CompiledStyle) => {
  const { line, area } = onScreen(style, useAtomValue(pixelRatioAtom))
  return { strokeWidth: 0.75 * (line ?? TODAYS_LINE), fillOpacity: area === null ? 0.16 : area * 0.6 }
}
