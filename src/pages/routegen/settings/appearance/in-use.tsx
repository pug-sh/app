import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { accessModeAtom, resolvableLibraryAtom, resolvedThemeAtom, themeSelectionAtom } from '@/data/theme.atoms'
import { themeCatalogAtom } from '@/data/theme-catalog.atoms'
import { cn } from '@/lib/utils'
import { listingOf } from '@/pages/routegen/settings/gallery-themes'
import ThemePreview from '@/pages/routegen/settings/theme-preview'
import { shownPolarity } from '@/pages/routegen/settings/theme-target'
import { compileOnce } from '@/theme/compile'
import { parseReference } from '@/theme/reference'
import { themeName } from './names'
import type { ProjectTheme } from './project-theme'

// The theme the list applies to, as it's on screen, then its details, then where your own theme stands. Nothing here
// picks a target: a theme's own buttons say where it goes.
const InUse = ({
  split,
  project,
  onSplit,
  children,
}: {
  split: boolean
  project: ProjectTheme | null
  onSplit: () => void
  children: ReactNode
}) => {
  const selection = useAtomValue(themeSelectionAtom)
  const library = useAtomValue(resolvableLibraryAtom)
  const catalog = useAtomValue(themeCatalogAtom).themes
  const mode = useAtomValue(resolvedThemeAtom)
  const access = useAtomValue(accessModeAtom)
  const name = (reference: string) => themeName(reference, library, catalog)

  // From the copy, then the catalog: a theme the file hasn't reached yet is still drawn.
  const drawn = (reference: string) => {
    const target = parseReference(reference)?.target ?? reference
    const copy = library.find(entry => entry.id === target)
    const family = copy?.family ?? listingOf(catalog, target)?.theme.family
    if (!family) return null
    return compileOnce({
      id: target,
      builtin: copy?.builtin ?? false,
      family,
      polarity: shownPolarity(family, mode),
      access,
    })
  }
  const holds = project?.holds
  const yours = selection[split ? mode : 'light']
  const compiled = drawn(holds ?? yours)

  const [inLight, inDark] = [name(selection.light), name(selection.dark)]
  let caption = t`Your theme`
  let elsewhere: string | null = null
  if (holds) {
    caption = t`This project`
    elsewhere = split
      ? t`Your theme is ${inLight} in light and ${inDark} in dark. It shows in projects without one of their own.`
      : t`Your theme, ${inLight}, shows in projects without one of their own.`
  } else if (split) {
    caption = mode === 'light' ? t`Your theme in light` : t`Your theme in dark`
    elsewhere = mode === 'light' ? t`In dark: ${inDark}.` : t`In light: ${inLight}.`
  }

  return (
    <>
      <SectionHeader title={t`In use`} />
      <figure className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            'h-11 w-17 shrink-0 overflow-hidden rounded-md border border-border/50',
            !compiled && 'bg-muted',
          )}
        >
          {compiled && <ThemePreview compiled={compiled} />}
        </span>
        <figcaption className="min-w-0">
          <span className="block text-xs text-muted-foreground">{caption}</span>
          <span className="block truncate text-sm font-medium">{holds && project ? project.chip : name(yours)}</span>
        </figcaption>
      </figure>
      {children}
      <div className="mt-2 space-y-1">
        {elsewhere && <p className="text-xs text-muted-foreground">{elsewhere}</p>}
        <Button variant="link" size="xs" onClick={onSplit} className="px-0">
          {split ? t`Use one theme for both` : t`Use a different theme for dark`}
        </Button>
      </div>
    </>
  )
}

export default InUse
