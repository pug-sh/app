import { useAtomValue } from 'jotai'
import { useState } from 'react'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { fetchStatusAtom, resolvableLibraryAtom } from '@/data/theme.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { cn } from '@/lib/utils'
import { describeReference, FetchStatusLine, fileName, statusOf } from '@/pages/routegen/settings/theme-status'
import { ignoredPin, missingMode } from '@/theme/choice'
import { parseReference } from '@/theme/reference'
import DefaultThemeControls from './default-theme-controls'

// What everyone in the project sees unless they pick their own, for admins (the page decides who). Every change saves
// at once through the page, whose one saving flag the theme buttons share.
const ProjectDefault = ({ saving, onSave }: { saving: boolean; onSave: (reference: string) => void }) => {
  const project = useAtomValue(activeProjectAtom)
  const library = useAtomValue(resolvableLibraryAtom)
  const statuses = useAtomValue(fetchStatusAtom)
  const [armed, setArmed] = useState(false)
  if (!project) return null

  const current = project.defaultTheme
  const described = describeReference(current, library)
  const status = statusOf(current, statuses)
  const ignored = ignoredPin(current, library)
  // Members differ in mode, so this says who lands on Pug. A pin that went wrong has its own line.
  const missing = ignored ? null : missingMode(current, library)
  const file = library.find(entry => entry.id === parseReference(current)?.target)
  let summary = 'No default. Members see their own theme.'
  if (described) {
    const where = described.host && described.host !== described.name ? ` (${described.host})` : ''
    summary = `${described.name}${where}, ${described.mode}`
  } else if (current !== '') {
    summary = 'The saved default can’t be used. Members see their own theme.'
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
    <section aria-label="Project default">
      <SectionHeader
        title="Project default"
        description="What everyone in this project sees, unless they pick their own"
      />
      <p className="text-sm">{summary}</p>
      {current === '' && <p className="mt-1 text-xs text-muted-foreground">Set one from a theme’s buttons below.</p>}
      {status && <FetchStatusLine status={status} />}
      {ignored && (
        <p className="mt-1 text-xs text-caution">
          Pinned to {ignored}, but the file has no {ignored} variant, so it follows each member’s mode.
        </p>
      )}
      {missing && file && (
        <p className="mt-1 text-xs text-caution">
          {fileName(file)} has no {missing} variant, so members in {missing} see Pug.
        </p>
      )}
      {current !== '' && (
        <div className="mt-4 space-y-4">
          {described && <DefaultThemeControls current={current} saving={saving} onSave={onSave} />}
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={clear}
            onBlur={() => setArmed(false)}
            className={cn(armed && 'text-negative')}
          >
            {armed ? 'Clear the default?' : 'Clear default'}
          </Button>
        </div>
      )}
    </section>
  )
}

export default ProjectDefault
