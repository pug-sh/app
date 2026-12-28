import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTakeBack } from '@/hooks/use-take-back'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { compiledTheme, type GalleryTheme, sourceLabel, tunedIn } from '@/pages/routegen/settings/gallery-themes'
import ThemeDetails from '@/pages/routegen/settings/theme-details'
import { IssueList, warningSummary } from '@/pages/routegen/settings/theme-issues'
import ThemeLargePreview from '@/pages/routegen/settings/theme-large-preview'
import ThemePreview from '@/pages/routegen/settings/theme-preview'
import { fileName } from '@/pages/routegen/settings/theme-status'
import { shownPolarity } from '@/pages/routegen/settings/theme-target'
import { ACCESS_MODES, type AccessMode, POLARITIES, type Polarity } from '@/theme/tokens'

const MODE_LABEL = {
  light: msg({ message: 'Light', context: 'a version of a theme' }),
  dark: msg({ message: 'Dark', context: 'a version of a theme' }),
} as const
const NO_VERSION = {
  light: msg`No light version. Pug shows in light.`,
  dark: msg`No dark version. Pug shows in dark.`,
} as const

const VERSIONS = [
  {
    access: ACCESS_MODES[0],
    label: msg`Standard`,
    show: { light: msg`Show light`, dark: msg`Show dark` },
  },
  {
    access: ACCESS_MODES[1],
    label: msg`High contrast`,
    show: { light: msg`Show light, high contrast`, dark: msg`Show dark, high contrast` },
  },
  {
    access: ACCESS_MODES[2],
    label: msg`Colourblind`,
    show: { light: msg`Show light, colourblind`, dark: msg`Show dark, colourblind` },
  },
  {
    access: ACCESS_MODES[3],
    label: msg`Both`,
    show: { light: msg`Show light, both`, dark: msg`Show dark, both` },
  },
]

const sameAccess = (a: AccessMode, b: AccessMode) => a.contrast === b.contrast && a.vision === b.vision

// Keyed by `id`, not label: a button that's been used keeps its element, and the focus, as its label changes.
export type ThemeButton = { id: string; label: string; disabled?: boolean; onClick?: () => void }
/** What the host offers for one theme: its buttons, the first the main one, and a line on what they did. */
export type ThemeActions = { buttons: ThemeButton[]; note?: ReactNode }

// Confirmation by button state, not a dialog: the first click arms it, the second removes.
const RemoveButton = ({ onRemove }: { onRemove: () => void }) => {
  const [armed, setArmed] = useState(false)
  const button = useTakeBack(armed, () => setArmed(false))
  return (
    <Button
      ref={button}
      variant="ghost"
      size="xs"
      aria-label={armed ? t`Confirm remove` : t`Remove theme`}
      onClick={() => (armed ? onRemove() : setArmed(true))}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      className={cn(armed && 'text-negative')}
    >
      {armed ? <Trans>Remove?</Trans> : <Trash2 />}
    </Button>
  )
}

// The close look at one theme, in place under its tile. Looking writes nothing, so it can't cost anyone a saved
// release, mode or choice: flipping a version only changes what's shown here, and it opens on the version the member
// sees. The buttons and the line under them are the host's, so whatever a click can't show is said where it was made.
const ThemePanel = ({
  theme,
  polarity,
  access,
  id,
  actions,
  onRemove,
  onClose,
}: {
  theme: GalleryTheme
  polarity: Polarity
  access: AccessMode
  id: string
  actions: ThemeActions
  onRemove?: () => void
  onClose: () => void
}) => {
  const [flip, setFlip] = useState<{ polarity: Polarity; access: AccessMode } | null>(null)
  const { family, entry, source, name } = theme
  const issues = entry?.issues ?? []
  const installed = source === 'installed'
  const shown = family && (flip ?? { polarity: shownPolarity(family, polarity), access })

  return (
    <div
      id={id}
      role="region"
      aria-label={t`${name} details`}
      className="col-span-full space-y-3 rounded-lg border border-border bg-card p-3"
    >
      <div className="flex items-start justify-between gap-3">
        {family ? (
          <ThemeDetails
            family={family}
            source={sourceLabel(source)}
            name={installed && entry ? fileName(entry) : undefined}
          />
        ) : (
          <p translate="no" className="text-sm font-medium">
            {name}
          </p>
        )}
        <Button variant="ghost" size="xs" onClick={onClose}>
          <Trans>Close</Trans>
        </Button>
      </div>
      {family && shown && (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <ThemeLargePreview compiled={compiledTheme({ ...theme, family }, shown.polarity, shown.access)} />
          <div className="grid grid-cols-2 gap-2">
            {POLARITIES.map(mode => (
              <div key={mode} className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{i18n._(MODE_LABEL[mode])}</p>
                {family.variants[mode] ? (
                  VERSIONS.map(version => {
                    const selected = shown.polarity === mode && sameAccess(shown.access, version.access)
                    return (
                      <button
                        key={version.label.id}
                        type="button"
                        aria-pressed={selected}
                        aria-label={i18n._(version.show[mode])}
                        onClick={() => setFlip({ polarity: mode, access: version.access })}
                        className={cn(
                          'flex w-full min-w-0 items-center gap-2 rounded-md border p-1 text-left text-xs transition-colors',
                          selected ? 'border-ring ring-1 ring-ring' : 'border-border hover:border-muted-foreground/50',
                        )}
                      >
                        <span className="block h-10 w-14 shrink-0 overflow-hidden rounded-sm">
                          <ThemePreview compiled={compiledTheme({ ...theme, family }, mode, version.access)} />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate">{i18n._(version.label)}</span>
                          {tunedIn(family, mode, version.access) && (
                            <span className="block text-muted-foreground">
                              <Trans>tuned</Trans>
                            </span>
                          )}
                        </span>
                      </button>
                    )
                  })
                ) : (
                  <p className="text-xs text-muted-foreground">{i18n._(NO_VERSION[mode])}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {installed && family && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            {issues.length === 0 ? t`Checks passed.` : warningSummary(issues)}
          </p>
          {issues.length > 0 && <IssueList issues={issues} />}
        </div>
      )}
      {!family && <IssueList issues={issues} />}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {family &&
            actions.buttons.map((button, index) => (
              <Button
                key={button.id}
                size="sm"
                variant={index === 0 ? 'default' : 'ghost'}
                disabled={button.disabled}
                focusableWhenDisabled
                onClick={button.onClick}
                className="aria-disabled:opacity-50"
              >
                {button.label}
              </Button>
            ))}
          {installed && onRemove && (
            <span className="ml-auto">
              <RemoveButton onRemove={onRemove} />
            </span>
          )}
        </div>
        {family && actions.note}
      </div>
    </div>
  )
}

export default ThemePanel
