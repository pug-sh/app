import { useSetAtom } from 'jotai'
import { useRef } from 'react'
import { toast } from 'sonner'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { useProjectNavigate } from '@/lib/project-path'
import { toastRPCError } from '@/lib/rpc-error'
import { DuplicateRefused, duplicateDashboardAtom } from './dashboard.atoms'

export const useDuplicateDashboard = () => {
  const duplicateDashboard = useSetAtom(duplicateDashboardAtom)
  const navigate = useProjectNavigate()
  const running = useRef(new Set<string>())
  return async (source: Dashboard) => {
    if (running.current.has(source.id)) return
    running.current.add(source.id)
    const id = toast.loading('Duplicating the dashboard')
    try {
      const copy = await duplicateDashboard(source.id)
      toast.success(`Created ${copy.displayName}`, {
        id,
        description: source.shareId ? "The copy isn't public." : undefined,
        action: { label: 'Open', onClick: () => navigate(`/dashboards/${copy.id}`) },
      })
    } catch (err) {
      if (err instanceof DuplicateRefused) toast.error(err.message, { id })
      else toastRPCError(err, 'Failed to duplicate dashboard', { id })
    } finally {
      running.current.delete(source.id)
    }
  }
}
