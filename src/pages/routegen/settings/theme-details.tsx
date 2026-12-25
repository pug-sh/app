import { t } from '@lingui/core/macro'
import type { ThemeFamily } from '@/theme/format'
import { formatCreated } from '@/theme/metadata'

// Who made a theme and when, and what it is: "Clay · by Pug · created Oct 2026 · themes.pug.sh".
const ThemeDetails = ({ family, source, name }: { family: ThemeFamily; source: string; name?: string }) => {
  const { author } = family
  const created = family.created && formatCreated(family.created)
  const byline = [author && t`by ${author}`, created && t`created ${created}`, source].filter(Boolean)
  return (
    <div className="space-y-0.5">
      <p className="text-sm">
        <span translate="no" className="font-medium">
          {name ?? family.name}
        </span>
        <span className="text-muted-foreground"> · {byline.join(' · ')}</span>
      </p>
      {family.description && <p className="text-xs text-muted-foreground">{family.description}</p>}
    </div>
  )
}

export default ThemeDetails
