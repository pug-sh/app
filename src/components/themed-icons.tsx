import { useAtomValue } from 'jotai'
import { LucideProvider } from 'lucide-react'
import type { ReactNode } from 'react'
import { themeStyleAtom } from '@/data/theme.atoms'
import { TODAYS_ICONS } from '@/theme/style'

/**
 * Draws the icons inside with the stroke the theme sets. Each icon is handed it as it draws, so one that sets a stroke
 * of its own keeps that, and a popup's icons take it too. A second React root's don't: it needs this around it as well.
 *
 * While the workspace picks its project, the page still wears the theme of its first paint, and this already says the
 * member's own. Where the two differ, the few icons of the app's frame change weight once.
 */
export const ThemedIcons = ({ children }: { children: ReactNode }) => {
  const { icons } = useAtomValue(themeStyleAtom)
  return <LucideProvider strokeWidth={icons}>{children}</LucideProvider>
}

/** Draws the icons inside as Pug does, under any theme. */
export const PugIcons = ({ children }: { children: ReactNode }) => (
  <LucideProvider strokeWidth={TODAYS_ICONS}>{children}</LucideProvider>
)
