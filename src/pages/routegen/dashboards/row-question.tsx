import { Trans } from '@lingui/react/macro'
import { Loader2, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { sentenceGap } from '@/lib/intl'

/** What a row turns into while it asks before something that can't be taken back. */
export const RowQuestion = ({
  question,
  consequence,
  action,
  icon: Icon,
  busy,
  onCancel,
  onConfirm,
}: {
  question: ReactNode
  consequence: ReactNode
  action: string
  icon: LucideIcon
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) => (
  <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
    <p className="min-w-0 text-sm">
      <span className="font-medium">{question}</span>
      {sentenceGap()}
      <span className="text-muted-foreground">{consequence}</span>
    </p>
    <div className="flex shrink-0 items-center gap-2">
      <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
        <Trans>Cancel</Trans>
      </Button>
      <Button variant="destructive" size="sm" onClick={onConfirm} disabled={busy}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />}
        {action}
      </Button>
    </div>
  </div>
)
