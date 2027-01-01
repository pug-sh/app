import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import BusyLabel from '@/components/busy-label'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { useTakeBack } from '@/hooks/use-take-back'
import { toastRPCError } from '@/lib/rpc-error'
import { goalsAtom, MAX_GOALS } from '../goals/goals.atoms'
import { setAsGoalAtom } from './ideas.atoms'

// Both say they are done only once the goals have the new one, so the page knows its goal by then.
const useSetAsGoal = (idea: Idea, onSet: () => void) => {
  const setAsGoal = useSetAtom(setAsGoalAtom)
  const [saving, setSaving] = useState(false)
  const save = async (instead?: Goal) => {
    setSaving(true)
    try {
      await setAsGoal(idea, instead)
      onSet()
    } catch (err) {
      toastRPCError(err, t`Couldn't set the goal`)
    } finally {
      setSaving(false)
    }
  }
  return { saving, save }
}

// Makes an idea that holds up a goal. A project that has all its goals picks the one that gives way in a line below.
export const SetAsGoal = ({
  idea,
  replacing,
  onReplace,
  onSet,
}: {
  idea: Idea
  replacing: boolean
  onReplace: () => void
  onSet: () => void
}) => {
  const goals = useAtomValue(goalsAtom)?.goals
  const { saving, save } = useSetAsGoal(idea, onSet)
  const isFull = !!goals && goals.length >= MAX_GOALS
  return (
    <Button
      variant="outline"
      size="sm"
      aria-expanded={isFull ? replacing : undefined}
      disabled={saving}
      focusableWhenDisabled
      onClick={isFull ? onReplace : () => save()}
      className="print:hidden"
    >
      <BusyLabel busy={saving}>
        <Trans>Set as goal</Trans>
      </BusyLabel>
    </Button>
  )
}

// One press on a goal asks, and a second one replaces it as it was then: the server refuses that when somebody has
// changed it meanwhile.
export const ReplaceGoal = ({ idea, onSet }: { idea: Idea; onSet: () => void }) => {
  const goals = useAtomValue(goalsAtom)?.goals ?? []
  const { saving, save } = useSetAsGoal(idea, onSet)
  const [asked, setAsked] = useState<Goal>()
  const question = useTakeBack(asked !== undefined, () => setAsked(undefined))
  const press = async (goal: Goal) => {
    if (asked?.id !== goal.id) {
      setAsked(goal)
      return
    }
    await save(asked)
    setAsked(undefined)
  }
  return (
    <div
      onMouseLeave={() => setAsked(undefined)}
      onBlur={({ currentTarget, relatedTarget }) => !currentTarget.contains(relatedTarget) && setAsked(undefined)}
      className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground print:hidden"
    >
      <span>{t`Replace one of your ${MAX_GOALS} goals:`}</span>
      {goals.map(goal => {
        const name = (
          <span translate="no" className="inline-block max-w-40 truncate align-bottom">
            <TwemojiText>{goal.displayName}</TwemojiText>
          </span>
        )
        const isAsked = asked?.id === goal.id
        return (
          <Button
            key={goal.id}
            ref={isAsked ? question : undefined}
            variant="outline"
            size="sm"
            disabled={saving}
            focusableWhenDisabled
            onClick={() => press(goal)}
          >
            <BusyLabel busy={saving && isAsked}>
              {isAsked ? (
                // Its own element, or the button's gap would stand between the words. Keyed, or a page translator would
                // leave them beside the name when the question goes.
                <span key="question" className="text-negative">
                  <Trans>Replace {name}?</Trans>
                </span>
              ) : (
                name
              )}
            </BusyLabel>
          </Button>
        )
      })}
    </div>
  )
}
