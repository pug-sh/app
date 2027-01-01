import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import type { Goal, GoalSuggestion } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { toastRPCError } from '@/lib/rpc-error'
import { createGoalAtom } from './goals.atoms'
import { sameEvent } from './same-event'

/** How many stand side by side at most. */
export const MAX_SUGGESTIONS = 5

const isNew = ({ event }: GoalSuggestion, goals: Goal[]) => !!event && !goals.some(goal => sameEvent(goal.event, event))

/**
 * What visitors already do that could be a goal, and what sets one of them. There are none where the server can't say, and
 * nothing before it has answered. It is asked once the goals are there.
 */
export const useSuggestions = (goals: Goal[] | null) => {
  const goalsRPC = useAtomValue(goalsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const addGoal = useSetAtom(createGoalAtom)
  const [saving, setSaving] = useState<GoalSuggestion | null>(null)
  // Asked for again with every change to the goals: the server leaves out what is one.
  const { data, error } = useDebouncedQuery(
    stringifyQueryKey(goals?.map(({ id, etag }) => [id, etag])),
    signal => goalsRPC.suggest({}, { headers, signal }),
    { enabled: goals !== null, debounceMs: 0 },
  )
  // The last answer stays while the next is on its way, so a goal just set is taken out of it here.
  const suggestions = error ? [] : data?.suggestions.filter(each => isNew(each, goals ?? []))

  // Says whether it is a goal now.
  const add = async (suggestion: GoalSuggestion) => {
    const { displayName, event } = suggestion
    if (!event) return false
    setSaving(suggestion)
    try {
      await addGoal({ displayName, event }, true)
      return true
    } catch (err) {
      toastRPCError(err, t`Couldn't add the goal`)
      return false
    } finally {
      setSaving(null)
    }
  }

  return { suggestions, saving, add }
}
