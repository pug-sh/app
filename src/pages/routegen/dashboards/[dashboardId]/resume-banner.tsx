import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { formatRelative } from '@/hooks/use-relative-time'
import { sentenceGap } from '@/lib/intl'

const startedText = (kind: 'resume' | 'conflict', drops: boolean, startedAt: number) => {
  const ago = formatRelative(new Date(startedAt))
  if (kind === 'resume' && !drops) return t`started ${ago}`
  const started = kind === 'resume' ? t`started ${ago}.` : t`started ${ago}. Saving your edits replaces that change.`
  if (!drops) return started
  return started + sentenceGap() + t`Resuming drops your edits to charts that can't be shown right now.`
}

// Shown in view mode when a draft is still parked in localStorage: 'resume' when
// the dashboard is unchanged since the draft started, 'conflict' when it drifted.
// With either, resuming `drops` the edits to a chart the server can't read now.
export const ResumeBanner = ({
  kind,
  drops,
  startedAt,
  onDiscard,
  onResume,
}: {
  kind: 'resume' | 'conflict'
  drops: boolean
  startedAt: number
  onDiscard: () => void
  onResume: () => void
}) => {
  const warns = kind === 'conflict' || drops
  return (
    <div
      className={[
        'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border px-4 py-2 text-sm',
        warns ? 'border-warning/25 bg-warning/10 text-caution' : 'border-border bg-card dark:border-foreground/15',
      ].join(' ')}
    >
      <div className="min-w-0 grow basis-60">
        <span className="font-medium">
          {kind === 'resume' ? t`Unsaved edits` : t`Dashboard changed since you started`}
        </span>
        <span className={warns ? 'ml-2' : 'ml-2 text-muted-foreground'}>{startedText(kind, drops, startedAt)}</span>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <Button size="sm" variant="ghost" onClick={onDiscard}>
          <Trans>Discard</Trans>
        </Button>
        <Button size="sm" onClick={onResume}>
          {warns ? t`Resume anyway` : t`Resume`}
        </Button>
      </div>
    </div>
  )
}
