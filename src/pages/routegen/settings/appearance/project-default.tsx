import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useState } from 'react'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { fetchStatusAtom, resolvableLibraryAtom } from '@/data/theme.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { useTakeBack } from '@/hooks/use-take-back'
import { cn } from '@/lib/utils'
import {
  describeReference,
  FetchStatusLine,
  fileName,
  statusOf,
  withMode,
} from '@/pages/routegen/settings/theme-status'
import { ignoredPin, missingMode } from '@/theme/choice'
import { parseReference } from '@/theme/reference'
import type { Polarity } from '@/theme/tokens'
import DefaultThemeControls from './default-theme-controls'

const ignoredPinNote = (pin: Polarity) =>
  pin === 'light'
    ? t`Pinned to light, but the file has no light variant, so it follows each member’s mode.`
    : t`Pinned to dark, but the file has no dark variant, so it follows each member’s mode.`

const missingModeNote = (name: string, missing: Polarity) =>
  missing === 'light'
    ? t`${name} has no light variant, so members in light see Pug.`
    : t`${name} has no dark variant, so members in dark see Pug.`

// What everyone in the project sees unless they pick their own, for admins (the page decides who). Every change saves
// at once through the page, whose one saving flag the theme buttons share.
const ProjectDefault = ({ saving, onSave }: { saving: boolean; onSave: (reference: string) => void }) => {
  const project = useAtomValue(activeProjectAtom)
  const library = useAtomValue(resolvableLibraryAtom)
  const statuses = useAtomValue(fetchStatusAtom)
  const [armed, setArmed] = useState(false)
  const clearButton = useTakeBack(armed, () => setArmed(false))
  if (!project) return null

  const current = project.defaultTheme
  const described = describeReference(current, library)
  const status = statusOf(current, statuses)
  const ignored = ignoredPin(current, library)
  // Members differ in mode, so this says who lands on Pug. A pin that went wrong has its own line.
  const missing = ignored ? null : missingMode(current, library)
  const file = library.find(entry => entry.id === parseReference(current)?.target)
  let summary = t`No default. Members see their own theme.`
  if (described) {
    const where = described.host && described.host !== described.name ? ` (${described.host})` : ''
    summary = withMode(`${described.name}${where}`, described.mode)
  } else if (current !== '') {
    summary = t`The saved default can’t be used. Members see their own theme.`
  }

  // Clearing takes a second click on the same button, its label the confirmation.
  const clear = () => {
    if (!armed) {
      setArmed(true)
      return
    }
    setArmed(false)
    onSave('')
  }

  return (
    <section aria-label={t`Project default`}>
      <SectionHeader
        title={t`Project default`}
        description={t`What everyone in this project sees, unless they pick their own`}
      />
      <p className="text-sm">{summary}</p>
      {current === '' && (
        <p className="mt-1 text-xs text-muted-foreground">
          <Trans>Set one from a theme’s buttons below.</Trans>
        </p>
      )}
      {status && <FetchStatusLine status={status} />}
      {ignored && <p className="mt-1 text-xs text-caution">{ignoredPinNote(ignored)}</p>}
      {missing && file && <p className="mt-1 text-xs text-caution">{missingModeNote(fileName(file), missing)}</p>}
      {current !== '' && (
        <div className="mt-4 space-y-4">
          {described && <DefaultThemeControls current={current} saving={saving} onSave={onSave} />}
          <Button
            ref={clearButton}
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={clear}
            onBlur={() => setArmed(false)}
            className={cn(armed && 'text-negative')}
          >
            {armed ? t`Clear the default?` : t`Clear default`}
          </Button>
        </div>
      )}
    </section>
  )
}

export default ProjectDefault
