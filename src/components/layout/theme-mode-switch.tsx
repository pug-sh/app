import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Moon, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { resolvedThemeAtom, storageRefused, themeChoiceAtom, themeModeAtom } from '@/data/theme.atoms'
import { cn } from '@/lib/utils'

export const ThemeModeSwitch = ({ className }: { className?: string }) => {
  const setTheme = useSetAtom(themeModeAtom)
  // A pinned mode wins over the member's setting, so the toggle is locked: flipping a setting that
  // changes nothing on screen would read as a bug.
  const pin = useAtomValue(themeChoiceAtom).pin
  const shown = useAtomValue(resolvedThemeAtom)
  const next = shown === 'dark' ? 'light' : 'dark'
  const Icon = shown === 'dark' ? Moon : Sun

  let title = next === 'dark' ? t`Switch to dark mode` : t`Switch to light mode`
  if (pin) title = pin === 'dark' ? t`This project is always dark` : t`This project is always light`

  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={pin !== undefined}
      onClick={() => {
        if (!setTheme(next)) toast.error(storageRefused())
      }}
      className={cn(
        'flex size-7 items-center justify-center rounded-md text-muted-foreground outline-hidden ring-sidebar-ring transition-colors hover:text-foreground focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4',
        className,
      )}
    >
      <Icon />
    </button>
  )
}
