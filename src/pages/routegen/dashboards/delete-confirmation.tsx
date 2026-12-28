import { Trans } from '@lingui/react/macro'
import { Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { sentenceGap } from '@/lib/intl'

export type DashboardDeleteTarget = { type: 'dashboard'; dashboardId: string; displayName: string }

export const DashboardDeleteConfirmation = ({
  target,
  deleting,
  onCancel,
  onConfirm,
}: {
  target: DashboardDeleteTarget
  deleting: boolean
  onCancel: () => void
  onConfirm: () => void
}) => {
  const name = <span translate="no">{target.displayName}</span>
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
      <p className="min-w-0 text-sm">
        <span className="font-medium">
          {target.displayName ? <Trans>Delete {name}?</Trans> : <Trans>Delete dashboard?</Trans>}
        </span>
        {sentenceGap()}
        <span className="text-muted-foreground">
          <Trans>This cannot be undone.</Trans>
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={deleting}>
          <Trans>Cancel</Trans>
        </Button>
        <Button variant="destructive" size="sm" onClick={onConfirm} disabled={deleting}>
          {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
          <Trans>Delete</Trans>
        </Button>
      </div>
    </div>
  )
}
