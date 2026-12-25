import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { useCan } from '@/auth/can'
import ProjectLink from '@/components/project-link'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { cn } from '@/lib/utils'
import { goalsAtom, loadGoalNamesAtom } from './goals.atoms'

// The way to goals from what pug's guess counted, for who can set one in a project without any.
export function PickGoals({
  className,
  holdsRoom = true,
}: {
  className?: string
  // Whether it has its room before the answer is in, so that nothing beside it moves. Where the project most likely has
  // goals, that room would only be a gap.
  holdsRoom?: boolean
}) {
  const canPick = useCan()('create', 'goal')
  const projectId = useAtomValue(activeProjectAtom)?.id
  const found = useAtomValue(goalsAtom)
  const load = useSetAtom(loadGoalNamesAtom)
  useEffect(() => {
    if (projectId && canPick) void load()
  }, [projectId, canPick, load])

  if (!canPick) return null
  if (found?.goals?.length !== 0) {
    if (!holdsRoom) return null
    return (
      <span aria-hidden className={cn('invisible whitespace-nowrap print:hidden', className)}>
        <Trans>Pick what counts</Trans>
      </span>
    )
  }
  return (
    <ProjectLink
      href="/settings/project"
      className={cn('whitespace-nowrap text-link underline-offset-4 hover:underline print:hidden', className)}
    >
      <Trans>Pick what counts</Trans>
    </ProjectLink>
  )
}
