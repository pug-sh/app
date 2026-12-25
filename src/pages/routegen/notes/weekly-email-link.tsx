import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { AlertKind } from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import ProjectLink from '@/components/project-link'
import { alertSubscriptionAtom, loadAlertSubscriptionAtom } from '@/data/alerts.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'

// Leads to the switch for the weekly email, while that is off.
export function WeeklyEmailLink() {
  const projectId = useAtomValue(activeProjectAtom)?.id
  const choices = useAtomValue(alertSubscriptionAtom)
  const load = useSetAtom(loadAlertSubscriptionAtom)

  useEffect(() => {
    if (projectId) void load()
  }, [projectId, load])

  const weekly = choices?.emails?.find(({ kind }) => kind === AlertKind.WEEK_SUMMARY)
  if (!weekly || weekly.subscribed) return null
  return (
    <ProjectLink href="/settings/notifications" className="text-link underline-offset-4 hover:underline">
      <Trans>Get this by email on Mondays</Trans>
    </ProjectLink>
  )
}
