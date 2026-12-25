import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { formatRelative } from '@/hooks/use-relative-time'

const startedText = (kind: 'resume' | 'conflict', startedAt: number) => {
  const ago = formatRelative(new Date(startedAt))
  if (kind === 'resume') return t`started ${ago}`
  return t`started ${ago}. Saving your edits replaces that change.`
}

// Shown in view mode when a draft is still parked in localStorage: 'resume' when
// the dashboard is unchanged since the draft started, 'conflict' when it drifted.
export const ResumeBanner = ({
  kind,
  startedAt,
  onDiscard,
  onResume,
}: {
  kind: 'resume' | 'conflict'
  startedAt: number
  onDiscard: () => void
  onResume: () => void
}) => (
  <div
    className={[
      'flex items-center justify-between gap-3 rounded-lg border px-4 py-2 text-sm',
      kind === 'resume'
        ? 'border-border bg-card dark:border-foreground/15'
        : 'border-warning/25 bg-warning/10 text-caution',
    ].join(' ')}
  >
    <div className="min-w-0">
      <span className="font-medium">
        {kind === 'resume' ? t`Unsaved edits` : t`Dashboard changed since you started`}
      </span>
      <span className={kind === 'resume' ? 'ml-2 text-muted-foreground' : 'ml-2'}>{startedText(kind, startedAt)}</span>
    </div>
    <div className="flex shrink-0 items-center gap-2">
      <Button size="sm" variant="ghost" onClick={onDiscard}>
        <Trans>Discard</Trans>
      </Button>
      <Button size="sm" onClick={onResume}>
        {kind === 'resume' ? t`Resume` : t`Resume anyway`}
      </Button>
    </div>
  </div>
)
