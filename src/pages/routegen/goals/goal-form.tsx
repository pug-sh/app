import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import type { Goal, GoalCounts } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import { FilterBuilder } from '@/components/event-filters/filter-builder'
import { FilterChip } from '@/components/event-filters/filter-chip'
import { useScopedSchema, useSuggestions } from '@/components/event-filters/hooks'
import { EventChip } from '@/components/event-filters/pickers'
import { ApplyFooter, SingleValueEditor } from '@/components/event-filters/value-editors'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { isComposing } from '@/lib/composing'
import { i18n } from '@/lib/language'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import {
  ensureFilterSchemaAtom,
  filterSchemaAtom,
  filterSchemaErrorAtom,
} from '@/pages/routegen/events/filter-schema.atoms'
import { countSentence } from './goal-count'
import {
  asStored,
  choiceOf,
  cleanName,
  cutName,
  eventOf,
  type GoalChoice,
  type GoalType,
  goalName,
  isComplete,
  pagePath,
  TYPE_LABELS,
} from './goal-event'
import { createGoalAtom, goalsAtom, updateGoalAtom } from './goals.atoms'
import { sameEvent } from './same-event'

const nothingOf = (type: GoalType): GoalChoice => {
  if (type === 'page') return { type, path: '' }
  if (type === 'button') return { type, text: '' }
  return { type, entry: createEntry('') }
}

// Where the pages and the buttons to pick from come from.
const PICKS = {
  page: { property: '$pathname', source: PropertySource.AUTO, kind: 'page_view' },
  button: { property: 'text', source: PropertySource.CUSTOM, kind: 'click' },
}

// A new goal starts as a page, or as an event in a project that has sent no page views, such as an app's.
const startType = (events: EventNameMeta[] = []): GoalType =>
  events.length > 0 && !events.some(({ name }) => name === PICKS.page.kind) ? 'event' : 'page'

// A page or a button, picked from the ones the project has sent or typed.
const SeenPicker = ({
  type,
  value,
  onPick,
  children,
}: {
  type: keyof typeof PICKS
  value: string
  onPick: (value: string) => void
  children: ReactNode
}) => {
  const { property, source, kind } = PICKS[type]
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const { suggestions, loaded, error } = useSuggestions(open ? property : '', source, kind)
  // A page with a slash at its end is the same page.
  const options = type === 'page' ? [...new Set(suggestions.map(pagePath))] : suggestions

  const pick = (picked: string) => {
    if (picked.trim()) onPick(picked)
    setOpen(false)
  }
  // A menu that was only opened still holds the value it has.
  const pickTyped = () => pick(draft === value ? value : asStored[type](draft))

  return (
    <Popover
      open={open}
      onOpenChange={(next, { reason }) => {
        if (next) setDraft(value)
        // What was typed counts wherever they click next, and Escape drops it.
        if (next || reason === 'escape-key') setOpen(next)
        else pickTyped()
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="sm" className="max-w-full font-normal" />}>
        {children}
        <ChevronDown className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <SingleValueEditor
          property={property}
          value={draft}
          onChange={setDraft}
          onPick={pick}
          onCommit={pickTyped}
          suggestions={options}
          loaded={loaded}
          error={error}
          footer={<ApplyFooter onClick={pickTyped} disabled={!draft.trim()} />}
        />
      </PopoverContent>
    </Popover>
  )
}

const EventPicker = ({ entry, onChange }: { entry: EventFilterEntry; onChange: (entry: EventFilterEntry) => void }) => {
  const { kind, filters } = entry
  const events = useAtomValue(filterSchemaAtom)?.events
  const eventsError = useAtomValue(filterSchemaErrorAtom)
  const ensureSchema = useSetAtom(ensureFilterSchemaAtom)
  const { schema, schemaError } = useScopedSchema(kind)
  // A goal is something visitors do, so the server refuses one that goes by who they are.
  const ownSchema = useMemo(() => schema && { ...schema, profilePropertyKeys: [] }, [schema])

  useEffect(() => {
    void ensureSchema()
  }, [ensureSchema])

  return (
    <>
      <EventChip
        value={kind}
        // Another event may not have the properties these filters name.
        onChange={picked => onChange({ ...entry, kind: picked, filters: picked === kind ? filters : [] })}
        events={events ?? []}
        eventsLoaded={events !== undefined}
        schemaError={eventsError}
      />
      {kind &&
        filters.map((filter, index) => (
          <FilterChip
            key={index}
            filter={filter}
            kindFilter={kind}
            onRemove={() => onChange({ ...entry, filters: filters.filter((_, i) => i !== index) })}
            onUpdate={next => onChange({ ...entry, filters: filters.map((each, i) => (i === index ? next : each)) })}
          />
        ))}
      {kind && (
        <FilterBuilder
          schema={ownSchema}
          schemaError={schemaError}
          kindFilter={kind}
          onAdd={filter => onChange({ ...entry, filters: [...filters, filter] })}
          disabled={limitReached(filters.length, QUERY_LIMITS.eventFilters, 'filters')}
        />
      )}
    </>
  )
}

const CountLine = ({ counts, pending, kind }: { counts?: GoalCounts; pending: boolean; kind: string }) => {
  if (pending) return <Skeleton className="h-3 w-56 bg-muted-foreground/15" />
  return counts ? countSentence(counts, kind) : <Trans>Couldn't count it just now</Trans>
}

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
  const canCount = repicked && isComplete(choice)
  const canSave = displayName !== '' && (repicked ? canCount : !!known)

  const key = stringifyQueryKey(eventOf(choice))
  const preview = useDebouncedQuery(key, signal => goalsRPC.preview({ event }, { headers, signal }), {
    enabled: canCount,
    debounceMs: 400,
  })
  const previewed = preview.dataKey === key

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
        <div className="inline-flex rounded-lg border border-border p-0.5">
          {(['page', 'button', 'event'] as const).map(type => (
            <button
              key={type}
              type="button"
              aria-pressed={choice.type === type}
              autoFocus={!goal && choice.type === type}
              onClick={() => {
                // Back on the goal's own kind, its own event is there again.
                if (type !== choice.type) setPicked(type === storedChoice?.type ? null : nothingOf(type))
              }}
              className={cn(
                'rounded-md px-2 py-0.5 text-xs font-medium transition-colors',
                choice.type === type ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {i18n._(TYPE_LABELS[type])}
            </button>
          ))}
        </div>
        {choice.type === 'page' && (
          <SeenPicker key="page" type="page" value={choice.path} onPick={path => setPicked({ type: 'page', path })}>
            {choice.path ? (
              <span translate="no" className="truncate font-mono text-xs">
                <TwemojiText>{pagePath(choice.path)}</TwemojiText>
              </span>
            ) : (
              <Trans>Pick a page</Trans>
            )}
          </SeenPicker>
        )}
        {choice.type === 'button' && (
          <SeenPicker
            key="button"
            type="button"
            value={choice.text}
            onPick={text => setPicked({ type: 'button', text })}
          >
            {choice.text ? (
              <span translate="no" className="truncate">
                <TwemojiText>{choice.text}</TwemojiText>
              </span>
            ) : (
              <Trans>Pick a button</Trans>
            )}
          </SeenPicker>
        )}
        {choice.type === 'event' && (
          <EventPicker entry={choice.entry} onChange={entry => setPicked({ type: 'event', entry })} />
        )}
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
        {canCount && (
          <CountLine counts={preview.data?.counts} pending={!previewed && !preview.error} kind={event.kind} />
        )}
        {known && !repicked && (
          <CountLine counts={known.counts} pending={!known.counts && counting} kind={event.kind} />
        )}
      </div>
    </form>
  )
}
