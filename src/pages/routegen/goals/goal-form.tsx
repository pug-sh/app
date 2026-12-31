import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useId, useMemo, useState } from 'react'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { useUnseen } from '@/hooks/use-unseen'
import { isComposing } from '@/lib/composing'
import { sizeViolation } from '@/lib/goal-link'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { filterSchemaAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { ChoiceFilters, ChoicePicker, ChoiceTypes, nothingOf, startType } from './choice-pickers'
import { CountLine } from './count-line'
import { countSentence } from './goal-count'
import { choiceOf, cleanName, cutName, eventOf, type GoalChoice, goalName, isComplete } from './goal-event'
import { createGoalAtom, goalsAtom, updateGoalAtom } from './goals.atoms'
import { sameEvent } from './same-event'

// In place of a count.
const CountsLater = ({ kind }: { kind: string }) => (
  <span className="min-w-0 wrap-anywhere">
    <Trans>
      No <span translate="no">{kind}</span> events yet. The goal counts once they come in.
    </Trans>
  </span>
)

// Adds a goal, or changes one in its row.
export const GoalForm = ({
  goal,
  start,
  counting = false,
  onClose,
}: {
  goal?: Goal
  // The event that a new one is filled in with.
  start?: EventFilter
  // Whether the goal's own count is still on its way.
  counting?: boolean
  onClose: () => void
}) => {
  const store = useStore()
  const goalsRPC = useAtomValue(goalsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const addGoal = useSetAtom(createGoalAtom)
  const changeGoal = useSetAtom(updateGoalAtom)
  // The goal as it was opened. Saving another row reads the list again, and somebody else's change of this one comes in
  // with it. A save goes over that only once a refusal has said so.
  const [opened, setOpened] = useState(goal)
  // Its count can come after it was opened, and isn't a change.
  const known = goal?.etag === opened?.etag ? goal : opened
  // By the events there are as the form opens. Ones that come in later would change it under someone's hands.
  const [blank] = useState(() => nothingOf(startType(store.get(filterSchemaAtom)?.events)))
  // Null until used. What nobody touched is never sent, or a save would undo what somebody else has changed.
  const [picked, setPicked] = useState<GoalChoice | null>(() => (start ? choiceOf(start) : null))
  const [typed, setTyped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const nameId = useId()

  const stored = known?.event
  const storedChoice = useMemo(() => stored && choiceOf(stored), [stored])
  const choice = picked ?? storedChoice ?? blank
  const event = create(EventFilterSchema, eventOf(choice))
  const repicked = picked !== null && !sameEvent(stored, event)
  const name = typed ?? known?.displayName ?? goalName(choice)
  const displayName = cleanName(name)
  const renamed = typed !== null && displayName !== known?.displayName
  const tooLong = repicked ? sizeViolation(event) : undefined
  const canCount = repicked && isComplete(choice) && !tooLong
  const canSave = displayName !== '' && (repicked ? canCount : !!known)

  const key = stringifyQueryKey(eventOf(choice))
  const preview = useDebouncedQuery(key, signal => goalsRPC.preview({ event }, { headers, signal }), {
    enabled: canCount,
    debounceMs: 400,
  })
  const previewed = preview.dataKey === key

  const pickedCounts = previewed ? preview.data?.counts : undefined
  const counts = repicked ? pickedCounts : known?.counts
  const events = choice.type === 'event' ? [event.kind] : []
  const unseen = useUnseen(events, {
    drawn: counts?.visitorCount ? events : [],
    answer: counts,
    onArrival: preview.retry,
  })
  const waits = unseen.length > 0 && !!counts

  // Goes on from the goal as it is now. A pick or a name that said the same as the old one would undo its change.
  const takeChanges = () => {
    if (!repicked) setPicked(null)
    if (!renamed) setTyped(null)
    setOpened(store.get(goalsAtom)?.goals?.find(({ id }) => id === known?.id) ?? known)
  }

  const save = async () => {
    if (!canSave || saving) return
    if (!renamed && !repicked) {
      onClose()
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      if (known) await changeGoal(known, { ...(renamed && { displayName }), ...(repicked && { event }) })
      else await addGoal({ displayName, event })
      onClose()
    } catch (err) {
      setSaving(false)
      const fallback = t`Couldn't save the goal`
      // Its row is gone by now, and this form with it.
      if (errorReason(err) === 'GOAL_NOT_FOUND') {
        toastRPCError(err, fallback)
        return
      }
      if (errorReason(err) === 'GOAL_CHANGED') takeChanges()
      setError(rpcErrorMessage(err, fallback))
    }
  }

  return (
    <form
      noValidate
      aria-label={goal ? t`Change the goal` : t`New goal`}
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        // An input method has an Escape of its own, which only drops what it was composing.
        if (e.key === 'Escape' && !saving && !isComposing(e)) onClose()
      }}
      className="space-y-2 py-3"
    >
      <fieldset disabled={saving} aria-label={t`What counts`} className="flex min-w-0 flex-wrap items-center gap-2">
        <ChoiceTypes
          type={choice.type}
          autoFocus={!goal}
          // Back on the goal's own kind, its own event is there again.
          onPick={type => setPicked(type === storedChoice?.type ? null : nothingOf(type))}
        />
        <ChoicePicker choice={choice} unseen={unseen} onPick={setPicked} />
        <ChoiceFilters choice={choice} onPick={setPicked} />
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={nameId} className="text-xs font-normal text-muted-foreground">
          <Trans>Name</Trans>
        </Label>
        <Input
          id={nameId}
          value={name}
          // No maxLength, which counts an emoji as two. Cutting what is still being composed would end the composing.
          onChange={e => setTyped((e.nativeEvent as InputEvent).isComposing ? e.target.value : cutName(e.target.value))}
          onCompositionEnd={e => setTyped(cutName(e.currentTarget.value))}
          autoFocus={!!goal}
          disabled={saving}
          className="min-w-36 flex-1"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!canSave || saving}
          focusableWhenDisabled
          className="aria-disabled:opacity-50"
        >
          <BusyLabel busy={saving}>
            <Trans>Save</Trans>
          </BusyLabel>
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
      <FieldError>{error}</FieldError>
      <div role="status" className="flex min-h-4 items-center text-xs text-muted-foreground">
        {tooLong && <span>{tooLong}</span>}
        {waits && <CountsLater kind={event.kind} />}
        {canCount && !waits && (
          <CountLine
            pending={!previewed && !preview.error}
            counted={preview.data?.counts && countSentence(preview.data.counts, event.kind)}
          />
        )}
        {known && !repicked && !waits && (
          <CountLine
            pending={!known.counts && counting}
            counted={known.counts && countSentence(known.counts, event.kind)}
          />
        )}
      </div>
    </form>
  )
}
