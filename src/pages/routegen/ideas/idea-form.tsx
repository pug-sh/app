import { create } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { type Ref, useId, useState } from 'react'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal, GoalCounts } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { FieldError } from '@/components/ui/field'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { createEntry } from '@/hooks/use-event-filters'
import { isComposing } from '@/lib/composing'
import { sizeViolation } from '@/lib/goal-link'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { filterSchemaAtom, filterSchemaErrorAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { ChoiceFilters, ChoicePicker, ChoiceTypes, nothingOf, PickerButton, startType } from '../goals/choice-pickers'
import { CountLine } from '../goals/count-line'
import { choiceOf, eventOf, type GoalChoice, isComplete } from '../goals/goal-event'
import { sameEvent } from '../goals/same-event'
import { type Aim, outcomeOf } from './aims'
import { writeIdeaAtom } from './ideas.atoms'
import { LARGE } from './look'
import { AimName } from './thing-name'
import { EventItem, ThingPicker } from './thing-picker'
import { useIsHere } from './use-is-here'

// What the idea is to get more of, which is the choice over the page as well.
const AimPicker = ({
  aim: { event: picked, goal: pickedGoal },
  goals,
  canComeBack,
  except,
  onPick,
}: {
  aim: Aim<Goal>
  goals: Goal[]
  canComeBack: boolean
  // What the idea is about, which can't be its own result. None before it is picked.
  except?: EventFilter
  // With nothing where people come back.
  onPick: (event?: EventFilter) => void
}) => {
  const [open, setOpen] = useState(false)
  const events = useAtomValue(filterSchemaAtom)?.events
  const eventsError = useAtomValue(filterSchemaErrorAtom)
  const pick = (event?: EventFilter) => {
    setOpen(false)
    onPick(event)
  }
  const otherGoals = goals.filter(({ event }) => event && !sameEvent(event, except))
  // Without the goals', which have a name of their own above.
  const otherEvents = events
    ?.map(({ name }) => create(EventFilterSchema, { kind: name }))
    .filter(event => ![except, ...goals.map(goal => goal.event)].some(each => sameEvent(each, event)))
  const name = picked && <AimName event={picked} goal={pickedGoal} />

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton>
        <span className="truncate">
          {name ? <Trans>reach “{name}”</Trans> : <Trans>come back in the second week</Trans>}
        </span>
      </PickerButton>
      <PopoverContent align="start" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={t`Search...`} className="text-xs" />
          <CommandList label={t`What they do more often`}>
            <CommandEmpty className="py-4 text-xs">{t`No events found`}</CommandEmpty>
            {canComeBack && (
              <CommandGroup>
                <CommandItem
                  value="result:return"
                  keywords={[t`come back in the second week`]}
                  onSelect={() => pick()}
                  data-checked={!picked}
                  className="py-1.5 text-xs"
                >
                  <Trans>come back in the second week</Trans>
                </CommandItem>
              </CommandGroup>
            )}
            {otherGoals.length > 0 && (
              <CommandGroup heading={t`Reach a goal`}>
                {otherGoals.map(({ id, displayName, event }) => (
                  <CommandItem
                    key={id}
                    value={`goal:${id}`}
                    keywords={[displayName]}
                    onSelect={() => pick(event)}
                    data-checked={id === pickedGoal?.id}
                    className="py-1.5 text-xs"
                  >
                    <span translate="no" className="truncate">
                      <TwemojiText>{displayName}</TwemojiText>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {!events && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {eventsError ? <Trans>Failed to load events</Trans> : <Trans>Loading event names...</Trans>}
              </p>
            )}
            {!!otherEvents?.length && (
              <CommandGroup heading={t`Do an event`}>
                {otherEvents.map(event => (
                  <EventItem
                    key={event.kind}
                    kind={event.kind}
                    isPicked={sameEvent(event, picked)}
                    onPick={() => pick(event)}
                  />
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// How many did it, and never how many got to the result: whoever saw that first would try until one fits.
const countText = ({ visitorCount, afterArrivingVisitorCount }: GoalCounts, kind: string) => {
  // Who lands on a page or a screen hasn't opened it by that.
  const isView = kind === 'page_view' || kind === 'screen_view'
  const people = Number(isView ? afterArrivingVisitorCount : visitorCount)
  if (people === 0) return t`Nobody did this in the last 30 days.`
  return plural(people, {
    one: '# person did this in the last 30 days.',
    other: '# people did this in the last 30 days.',
  })
}

/** Asks what somebody thinks leads to an aim, and lets pug test it. */
export const IdeaForm = ({
  start,
  autoFocus,
  aim,
  goals,
  canComeBack,
  heading,
  onBegun,
  onChoose,
  onClose,
  onWritten,
}: {
  // The event that it is filled in with.
  start?: EventFilter
  // Whether somebody asked for it, and it doesn't stand there by itself.
  autoFocus: boolean
  aim: Aim<Goal>
  goals: Goal[]
  // Whether coming back is one of the choices.
  canComeBack: boolean
  heading: Ref<HTMLHeadingElement>
  // Called once it says what people do.
  onBegun: () => void
  onChoose: (event?: EventFilter) => void
  // Left out where there is nothing behind it to go back to.
  onClose?: () => void
  onWritten: (idea?: Idea) => void
}) => {
  const titleId = useId()
  const store = useStore()
  const goalsRPC = useAtomValue(goalsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const write = useSetAtom(writeIdeaAtom)
  // By the events there are as the form opens. Ones that come in later would change it under someone's hands.
  const [choice, setChoice] = useState<GoalChoice>(() =>
    start ? choiceOf(start) : nothingOf(startType(store.get(filterSchemaAtom)?.events)),
  )
  const pick = (next: GoalChoice) => {
    setChoice(next)
    if (isComplete(next)) onBegun()
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const isHere = useIsHere()

  const event = create(EventFilterSchema, eventOf(choice))
  const picked = isComplete(choice)
  const isSame = picked && sameEvent(event, aim.event)
  // Why it can't be tested as it is filled in.
  const problem = isSame ? t`An idea needs two different things.` : picked && sizeViolation(event)
  const canTest = picked && !problem

  const key = stringifyQueryKey(eventOf(choice))
  const preview = useDebouncedQuery(key, signal => goalsRPC.preview({ event }, { headers, signal }), {
    enabled: canTest,
    debounceMs: 400,
  })

  const save = async () => {
    if (!canTest || saving) return
    setSaving(true)
    setError(undefined)
    try {
      const idea = await write({ event, outcome: outcomeOf(aim) })
      if (!isHere()) return
      // The form stays until the next list where the answer doesn't say which idea it is.
      setSaving(false)
      onWritten(idea)
    } catch (err) {
      setSaving(false)
      setError(rpcErrorMessage(err, t`Couldn't write the idea down`))
    }
  }

  const name = aim.event && <AimName event={aim.event} goal={aim.goal} />
  const then = (
    <AimPicker
      aim={aim}
      goals={goals}
      canComeBack={canComeBack}
      except={picked ? event : undefined}
      onPick={onChoose}
    />
  )

  return (
    <>
      <h2 ref={heading} id={titleId} tabIndex={-1} className={LARGE}>
        {/* Keyed, since a page translator would keep the question of the choice before. */}
        <span key={aim.key}>
          {name ? (
            <Trans>What do you think leads to “{name}”?</Trans>
          ) : (
            <Trans>What do you think brings people back?</Trans>
          )}
        </span>
      </h2>
      <form
        noValidate
        aria-labelledby={titleId}
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
        onKeyDown={e => {
          // An input method has an Escape of its own, which only drops what it was composing.
          if (e.key === 'Escape' && !saving && !isComposing(e)) onClose?.()
        }}
        className="mt-6 space-y-3 print:hidden"
      >
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <ChoiceTypes type={choice.type} autoFocus={autoFocus} onPick={type => setChoice(nothingOf(type))} />
            {choice.type === 'event' ? (
              <ThingPicker
                kind={choice.entry.kind}
                // Another event may not have the properties that the filters name.
                onPick={kind => kind !== choice.entry.kind && pick({ type: 'event', entry: createEntry(kind) })}
              />
            ) : (
              <ChoicePicker choice={choice} onPick={pick} />
            )}
            <ChoiceFilters choice={choice} onPick={pick} />
          </div>
          <p className="max-w-lg text-sm leading-9 text-muted-foreground">
            {aim.event ? (
              <Trans>
                Pug checks whether visitors who do it {then} later that day more often than similar visitors.
              </Trans>
            ) : (
              <Trans>
                Pug checks whether people who do it on their first day {then} more often than similar people.
              </Trans>
            )}
          </p>
        </fieldset>
        <div role="status" className="flex min-h-4 items-center text-xs text-muted-foreground">
          {problem && <span>{problem}</span>}
          {canTest && (
            <CountLine
              pending={preview.dataKey !== key && !preview.error}
              counted={preview.data?.counts && countText(preview.data.counts, event.kind)}
            />
          )}
        </div>
        <div className="flex gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={!canTest || saving}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
          >
            <BusyLabel busy={saving}>
              <Trans>Let Pug test it</Trans>
            </BusyLabel>
          </Button>
          {onClose && (
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
          )}
        </div>
        <FieldError>{error}</FieldError>
      </form>
    </>
  )
}
