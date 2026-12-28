import { create } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { type ReactNode, useState } from 'react'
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
import { isComposing } from '@/lib/composing'
import { getSeriesColor } from '@/lib/event-colors'
import { sizeViolation } from '@/lib/goal-link'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { filterSchemaAtom, filterSchemaErrorAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { ChoiceFilters, ChoicePicker, ChoiceTypes, nothingOf, PickerButton, startType } from '../goals/choice-pickers'
import { CountLine } from '../goals/count-line'
import { choiceOf, eventOf, type GoalChoice, isComplete } from '../goals/goal-event'
import { sameEvent } from '../goals/same-event'
import { ResultName } from './event-name'
import { writeIdeaAtom } from './ideas.atoms'

// What an idea says that people do more often: come back, reach a goal, or do any event.
type Result = { is: 'return' } | { is: 'goal'; goal: Goal } | { is: 'event'; event: EventFilter }

const resultEvent = (result: Result) => {
  if (result.is === 'return') return undefined
  return result.is === 'goal' ? result.goal.event : result.event
}

const ResultPhrase = ({ result }: { result?: Result }) => {
  if (!result) return <Trans>pick what they do</Trans>
  if (result.is === 'return') return <Trans>come back in the second week</Trans>
  const event = resultEvent(result)
  if (!event) return null
  const name = <ResultName goal={result.is === 'goal' ? result.goal : undefined} event={event} />
  return result.is === 'goal' ? <Trans>reach {name}</Trans> : <Trans>do {name}</Trans>
}

const ResultPicker = ({
  result,
  goals,
  except,
  onPick,
}: {
  result?: Result
  goals: Goal[]
  // What the idea is about, which can't be its own result. None before it is picked.
  except?: EventFilter
  onPick: (result: Result) => void
}) => {
  const [open, setOpen] = useState(false)
  const events = useAtomValue(filterSchemaAtom)?.events
  const eventsError = useAtomValue(filterSchemaErrorAtom)
  const pick = (picked: Result) => {
    setOpen(false)
    onPick(picked)
  }
  const otherGoals = goals.filter(({ event }) => !sameEvent(event, except))
  // Without the goals', which have a name of their own above.
  const otherEvents = events
    ?.map(({ name }) => create(EventFilterSchema, { kind: name }))
    .filter(event => ![except, ...goals.map(goal => goal.event)].some(each => sameEvent(each, event)))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton>
        <span className="truncate">
          <ResultPhrase result={result} />
        </span>
      </PickerButton>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={t`Search...`} className="text-xs" />
          <CommandList label={t`What they do more often`}>
            <CommandEmpty className="py-4 text-xs">{t`No events found`}</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="result:return"
                keywords={[t`come back in the second week`]}
                onSelect={() => pick({ is: 'return' })}
                data-checked={result?.is === 'return'}
                className="py-1.5 text-xs"
              >
                <Trans>come back in the second week</Trans>
              </CommandItem>
            </CommandGroup>
            {otherGoals.length > 0 && (
              <CommandGroup heading={t`Reach a goal`}>
                {otherGoals.map(goal => (
                  <CommandItem
                    key={goal.id}
                    value={`goal:${goal.id}`}
                    keywords={[goal.displayName]}
                    onSelect={() => pick({ is: 'goal', goal })}
                    data-checked={result?.is === 'goal' && result.goal.id === goal.id}
                    className="py-1.5 text-xs"
                  >
                    <span translate="no" className="truncate">
                      <TwemojiText>{goal.displayName}</TwemojiText>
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
                  <CommandItem
                    key={event.kind}
                    value={event.kind}
                    onSelect={() => pick({ is: 'event', event })}
                    data-checked={result?.is === 'event' && result.event.kind === event.kind}
                    className="gap-1.5 py-1.5 text-xs"
                  >
                    <span
                      className="size-1 shrink-0 rounded-full"
                      style={{ backgroundColor: getSeriesColor(event.kind).dot }}
                    />
                    <span translate="no" className="truncate">
                      {event.kind}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// The idea in one sentence with two blanks. Whole for each way it can read: a page is opened, a button pressed and an
// event done, and only people who are new can come back in their second week.
const Sentence = ({
  type,
  isAboutReturn,
  what,
  then,
}: {
  type: GoalChoice['type']
  isAboutReturn: boolean
  what: ReactNode
  then: ReactNode
}) => {
  if (isAboutReturn) {
    switch (type) {
      case 'page':
        return (
          <Trans>
            People who open {what} on their first day {then} more often.
          </Trans>
        )
      case 'button':
        return (
          <Trans>
            People who press {what} on their first day {then} more often.
          </Trans>
        )
      case 'event':
        return (
          <Trans>
            People who do {what} on their first day {then} more often.
          </Trans>
        )
    }
  }
  switch (type) {
    case 'page':
      return (
        <Trans>
          People who open {what} more often {then} later that day.
        </Trans>
      )
    case 'button':
      return (
        <Trans>
          People who press {what} more often {then} later that day.
        </Trans>
      )
    case 'event':
      return (
        <Trans>
          People who do {what} more often {then} later that day.
        </Trans>
      )
  }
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

export const IdeaForm = ({
  start,
  goals,
  onClose,
  onWritten,
}: {
  // The event that it is filled in with.
  start?: EventFilter
  goals: Goal[]
  onClose: () => void
  onWritten: (idea: Idea) => void
}) => {
  const store = useStore()
  const goalsRPC = useAtomValue(goalsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const write = useSetAtom(writeIdeaAtom)
  // By the events and goals there are as the form opens. Ones that come in later would change it under someone's hands.
  const [startsWith] = useState(() => startType(store.get(filterSchemaAtom)?.events))
  const [choice, setChoice] = useState<GoalChoice>(() => (start ? choiceOf(start) : nothingOf(startsWith)))
  // An app lives by who comes back, and a website by its goals.
  const [result, setResult] = useState<Result | undefined>(() => {
    if (startsWith === 'event') return { is: 'return' }
    const goal = goals.find(each => !sameEvent(each.event, start))
    return goal && { is: 'goal', goal }
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const event = create(EventFilterSchema, eventOf(choice))
  const picked = isComplete(choice)
  const isSame = picked && !!result && sameEvent(event, resultEvent(result))
  // Why it can't be tested as it is filled in.
  const problem = isSame ? t`An idea needs two different things.` : picked && sizeViolation(event)
  const canTest = picked && !!result && !problem

  const key = stringifyQueryKey(eventOf(choice))
  const preview = useDebouncedQuery(key, signal => goalsRPC.preview({ event }, { headers, signal }), {
    enabled: picked && !problem,
    debounceMs: 400,
  })

  const save = async () => {
    if (!canTest || saving) return
    setSaving(true)
    setError(undefined)
    try {
      const about = resultEvent(result)
      const idea = await write({
        event,
        outcome: {
          kind: about ? { case: 'sameDayEvent', value: { event: about } } : { case: 'secondWeekReturn', value: {} },
        },
      })
      if (idea) onWritten(idea)
      else onClose()
    } catch (err) {
      setSaving(false)
      setError(rpcErrorMessage(err, t`Couldn't write the idea down`))
    }
  }

  const what = <ChoicePicker choice={choice} inSentence onPick={setChoice} />
  const then = <ResultPicker result={result} goals={goals} except={picked ? event : undefined} onPick={setResult} />

  return (
    <form
      noValidate
      aria-label={t`New idea`}
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        // An input method has an Escape of its own, which only drops what it was composing.
        if (e.key === 'Escape' && !saving && !isComposing(e)) onClose()
      }}
      className="mb-10 space-y-3 print:hidden"
    >
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <ChoiceTypes type={choice.type} autoFocus onPick={type => setChoice(nothingOf(type))} />
        <p className="text-sm leading-9">
          <Sentence type={choice.type} isAboutReturn={result?.is === 'return'} what={what} then={then} />
        </p>
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          <ChoiceFilters choice={choice} onPick={setChoice} />
        </div>
      </fieldset>
      <div role="status" className="flex min-h-4 items-center text-xs text-muted-foreground">
        {problem && <span>{problem}</span>}
        {picked && !problem && (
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
            <Trans>Test it</Trans>
          </BusyLabel>
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
      <FieldError>{error}</FieldError>
    </form>
  )
}
