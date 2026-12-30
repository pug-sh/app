import { t } from '@lingui/core/macro'
import { Globe, Lock } from 'lucide-react'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'

/** Where a shared dashboard or chart is, for anyone with the link. */
export const sharedPageUrl = (shareId: string) => `${window.location.origin}/shared/${shareId}`

/** Who can open a shared dashboard's page: anyone with the link, or only with its password too. */
export const shareMark = ({ hasSharePassword }: Pick<Dashboard, 'hasSharePassword'>) =>
  hasSharePassword ? { Icon: Lock, label: t`Password` } : { Icon: Globe, label: t`Public` }
