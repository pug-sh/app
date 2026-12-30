import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Trash2 } from 'lucide-react'
import { RowQuestion } from './row-question'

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
    <RowQuestion
      question={target.displayName ? <Trans>Delete {name}?</Trans> : <Trans>Delete dashboard?</Trans>}
      consequence={<Trans>This cannot be undone.</Trans>}
      action={t`Delete`}
      icon={Trash2}
      busy={deleting}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
