import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { useCan } from '@/auth/can'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { canBeGoal, goalHref } from '@/lib/goal-link'
import { goalsAtom, loadGoalNamesAtom, MAX_GOALS } from './goals.atoms'
import { sameEvent } from './same-event'

/** Counts a use of such a link, by the page it is on. */
export const countGoalLink = (place: 'events' | 'profile' | 'session' | 'replay' | 'insights', isGoal: boolean) =>
  trackFeature(
    isGoal
      ? { featureId: `${place}.see_goal`, featureName: "See an event's goal" }
      : { featureId: `${place}.set_goal`, featureName: 'Set an event as a goal' },
  )

/**
 * Where an event leads as a goal: to the one that it is already, or to the form of a new one with the event in it. Null
 * until the project's goals are known, and undefined where it leads to neither.
 */
export const useGoalLink = (event: EventFilter | undefined) => {
  const canAdd = useCan()('create', 'goal')
  const projectId = useAtomValue(activeProjectAtom)?.id
  const goals = useAtomValue(goalsAtom)?.goals
  const load = useSetAtom(loadGoalNamesAtom)
  const fits = useMemo(() => !!event && canBeGoal(event), [event])

  useEffect(() => {
    if (projectId && fits) void load()
  }, [projectId, fits, load])

  if (!event || !fits) return undefined
  if (!goals) return null
  const goal = goals.find(each => sameEvent(each.event, event))
  if (goal) return { href: `/goals?open=${goal.id}`, isGoal: true }
  return canAdd && goals.length < MAX_GOALS ? { href: goalHref(event), isGoal: false } : undefined
}
