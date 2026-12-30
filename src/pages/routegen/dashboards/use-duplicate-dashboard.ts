import { t } from '@lingui/core/macro'
import { useSetAtom } from 'jotai'
import { useRef } from 'react'
import { toast } from 'sonner'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { useProjectNavigate } from '@/lib/project-path'
import { toastRPCError } from '@/lib/rpc-error'
import { CopyRefused } from './copied'
import { duplicateDashboardAtom } from './dashboard.atoms'

export const useDuplicateDashboard = () => {
  const duplicateDashboard = useSetAtom(duplicateDashboardAtom)
  const navigate = useProjectNavigate()
  const running = useRef(new Set<string>())
  return async (source: Dashboard) => {
    if (running.current.has(source.id)) return
    running.current.add(source.id)
    const id = toast.loading(t`Duplicating the dashboard`)
    try {
      const copy = await duplicateDashboard(source.id)
      const name = copy.displayName
      toast.success(t`Created ${name}`, {
        id,
        description: source.shareId ? t`The copy isn't public.` : undefined,
        action: { label: t`Open`, onClick: () => navigate(`/dashboards/${copy.id}`) },
      })
    } catch (err) {
      if (err instanceof CopyRefused) toast.error(err.message, { id })
      else toastRPCError(err, t`Failed to duplicate dashboard`, { id })
    } finally {
      running.current.delete(source.id)
    }
  }
}
