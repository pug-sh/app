import { t } from '@lingui/core/macro'
import { useSetAtom, useStore } from 'jotai'
import { toast } from 'sonner'
import { useLocation } from 'wouter'
import { reportError } from '@/analytics/sentry'
import type { DashboardsServiceUpsertRequest } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { toastRPCError } from '@/lib/rpc-error'
import { arrivingAtom, COPY_TO_PROJECT, type Incoming, prepareForProjectAtom } from './copy.atoms'
import { createCopiedAtom } from './dashboard.atoms'

// Creates the copy right away in a project that has every name in it. Any other is opened, to ask what to use instead.
export const useCopyToProject = () => {
  const prepare = useSetAtom(prepareForProjectAtom)
  const createCopied = useSetAtom(createCopiedAtom)
  const arrive = useSetAtom(arrivingAtom)
  const store = useStore()
  const [, navigate] = useLocation()
  return async (copy: DashboardsServiceUpsertRequest, { id: projectId, displayName: project }: Project) => {
    const from = store.get(activeProjectAtom)?.id
    const waiting = store.get(arrivingAtom)
    const list = `/p/${projectId}/dashboards`
    const id = toast.loading(t`Copying to ${project}`)
    let incoming: Incoming
    try {
      incoming = await prepare(copy, projectId)
    } catch (err) {
      console.error('Failed to prepare the copy:', err)
      reportError(err)
      // Without the reason's own words, which can ask for a shorter time range. A lookup has none.
      toast.error(t`Failed to copy to ${project}`, { id })
      return
    }
    if (incoming.missing.length > 0) {
      // Somebody who opened another project meanwhile stays there, and so does whoever another copy has just taken to
      // its own. That one waits for the page to change, and this one would replace it.
      if (store.get(activeProjectAtom)?.id !== from || store.get(arrivingAtom) !== waiting) {
        toast.error(t`Failed to copy to ${project}`, { id })
        return
      }
      toast.dismiss(id)
      arrive({ projectId, incoming })
      navigate(list)
      return
    }
    try {
      const { id: dashboardId } = await createCopied(incoming.dashboard, { feature: COPY_TO_PROJECT, projectId })
      const action = { label: t`Open`, onClick: () => navigate(`${list}/${dashboardId}`) }
      toast.success(t`Copied to ${project}`, { id, action })
    } catch (err) {
      toastRPCError(err, t`Failed to copy to ${project}`, { id })
    }
  }
}
