import { create } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { atom, useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { useEffect, useId, useRef, useState } from 'react'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  CreateRequestSchema,
  type PreviewResponse,
  type SavedEvent,
  type SavedEventCounts,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { savedEventsRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { createSavedEventAtom, savedEventsAtom, updateSavedEventAtom } from '@/data/saved-events.atoms'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { useUnseen } from '@/hooks/use-unseen'
import { isComposing } from '@/lib/composing'
import { cleanName, cutName } from '@/lib/display-name'
import { sizeViolation } from '@/lib/goal-link'
import { limitReached, maxItems } from '@/lib/query-limits'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { usedIn } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import {
  ensureFilterSchemaAtom,
  filterSchemaAtom,
  filterSchemaErrorAtom,
  projectEventsAtom,
} from '@/pages/routegen/events/filter-schema.atoms'
import { sameEvent } from '@/pages/routegen/goals/same-event'
import { startOf } from './as-saved'
import { EventQueryRow } from './event-query-row'
import { fromProtoFilter, toProtoEventFilters } from './filter-proto'
import { filterViolation } from './filter-validation'
import { DisabledAddChip, EventChip } from './pickers'

const { displayName: NAME, events: EVENTS } = CreateRequestSchema.field

const lineOf = ({ kind, filters }: EventFilter) => createEntry(kind, { filters: filters.map(fromProtoFilter) })

const startingLines = (saved?: SavedEvent, row?: EventFilterEntry) => {
  if (saved) return saved.events.map(lineOf)
  return row ? startOf(row) : []
}

const sameEvents = (a: readonly EventFilter[], b: readonly EventFilter[]) =>
  a.length === b.length && a.every((event, i) => sameEvent(event, b[i]))

// Keyed by its numbers, and each sentence below by what it says: a page translator keeps the words of the last one.
const LineCount = ({ eventCount, userCount }: SavedEventCounts) => (
  <span key={`${eventCount} ${userCount}`} className="px-1 text-muted-foreground tabular-nums">
    <Plural value={Number(eventCount)} one="# time" other="# times" />
    {userCount > 0n && (
      <>
        {' · '}
        <Plural value={Number(userCount)} one="# person" other="# people" />
      </>
    )}
  </span>
)

const Sum = ({ times, people, several }: { times: number; people: number; several: boolean }) => {
  if (times === 0) return <Trans>Nobody did this in the last 30 days.</Trans>
  // Without a cookie, nobody can tell visitors apart.
  if (people === 0) {
    return (
      <Trans>
        <span className="text-foreground">
          <Plural value={times} one="# time" other="# times" />
        </span>{' '}
        in the last 30 days.
      </Trans>
    )
  }
  if (!several) {
    return (
      <Trans>
        <span className="text-foreground">
          <Plural value={times} one="# time" other="# times" />
        </span>{' '}
        by{' '}
        <span className="text-foreground">
          <Plural value={people} one="# person" other="# people" />
        </span>{' '}
        in the last 30 days.
      </Trans>
    )
  }
  return (
    <Trans>
      Together{' '}
      <span className="text-foreground">
        <Plural value={times} one="# time" other="# times" />
      </span>{' '}
      by{' '}
      <span className="text-foreground">
        <Plural value={people} one="# person" other="# people" />
      </span>{' '}
      in the last 30 days.
    </Trans>
  )
}

// What all of them come to, and why a chart's two measures differ by more than somebody might think.
const Together = ({ counts: { total, events, overlappingUserCount } }: { counts: PreviewResponse }) => {
  const times = Number(total?.eventCount ?? 0n)
  const people = Number(total?.userCount ?? 0n)
  const both = Number(overlappingUserCount)
  const didBoth = () => {
    if (events.length === 2) {
      return plural(both, {
        one: '# of them did both. Total events counts them twice, Unique users once.',
        other: '# of them did both. Total events counts them twice, Unique users once.',
      })
    }
    return plural(both, {
      one: '# of them did more than one of these. Total events counts each time, Unique users counts them once.',
      other: '# of them did more than one of these. Total events counts each time, Unique users counts them once.',
    })
  }
  return (
    <>
      <p key={`${times} ${people}`}>
        <Sum times={times} people={people} several={events.length > 1} />
      </p>
      {both > 0 && <p>{didBoth()}</p>}
    </>
  )
}

/** Makes a saved event, or changes one. */
export const SavedEventForm = ({
  saved,
  start,
  onSaved,
  onClose,
}: {
  // The one to change. Without it, a new one.
  saved?: SavedEvent
  // What a new one is filled in with: the row of a chart, and what somebody typed in its picker.
  start?: { row?: EventFilterEntry; name?: string }
  // Has the new one, which the project's list has by then.
  onSaved?: (saved: SavedEvent) => void
  onClose: () => void
}) => {
  const store = useStore()
  const savedEventsRPC = useAtomValue(savedEventsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const addSaved = useSetAtom(createSavedEventAtom)
  const changeSaved = useSetAtom(updateSavedEventAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const projectEvents = useAtomValue(projectEventsAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  // The saved event as it was opened. The list is read again now and then, and somebody else's change comes in with it.
  // A save goes over that only once a refusal has said so.
  const [opened, setOpened] = useState(saved)
  const [linesAtom] = useState(() => atom<EventFilterEntry[]>(startingLines(saved, start?.row)))
  const [lines, setLines] = useAtom(linesAtom)
  // Null until used. A name that nobody touched is never sent, or a save would undo what somebody else has changed.
  const [typed, setTyped] = useState(start?.name ? cutName(start.name, NAME) : null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<{ isName: boolean; message: string }>()
  const id = useId()
  // What a save ends with, by the chart as it is once the answer is there: its kind and its rows can change until then.
  // Nothing once the form is gone.
  const atEnd = useRef<{ onSaved?: typeof onSaved; onClose?: typeof onClose }>({})

  useEffect(() => {
    atEnd.current = { onSaved, onClose }
    return () => {
      atEnd.current = {}
    }
  })

  useEffect(() => {
    void readEvents()
  }, [readEvents])

  const events = toProtoEventFilters(lines).map(event => create(EventFilterSchema, event))
  const isEdited = !sameEvents(events, opened?.events ?? [])
  const name = typed ?? opened?.displayName ?? ''
  const displayName = cleanName(name, NAME)
  const isRenamed = typed !== null && displayName !== opened?.displayName
  const tooLong = sizeViolation(...events)
  const isBroken = lines.some(({ filters }) => filters.some(filter => filterViolation(filter)))
  const isComplete = events.length > 0 && !isBroken && !tooLong
  const canSave = isComplete && displayName !== ''

  const key = stringifyQueryKey(events)
  const preview = useDebouncedQuery(
    key,
    async signal => ({ asked: events, counts: await savedEventsRPC.preview({ events }, { headers, signal }) }),
    { enabled: isComplete, debounceMs: 400 },
  )
  const { asked = [], counts } = preview.data ?? {}
  const isCounted = preview.dataKey === key
  const isCounting = isComplete && !isCounted && !preview.error
  // Those of an answer to other lines too: a line's count stays while another one is added.
  const countOf = (event: EventFilter) => counts?.events[asked.findIndex(each => sameEvent(each, event))]

  const unseen = useUnseen(
    lines.map(({ kind }) => kind),
    {
      drawn: events.filter(event => countOf(event)?.eventCount).map(({ kind }) => kind),
      answer: counts,
      onArrival: preview.retry,
    },
  )

  const renderCount = (event: EventFilter) => {
    // Its name says so.
    if (unseen.includes(event.kind)) return null
    const count = countOf(event)
    if (count) return <LineCount {...count} />
    return isCounting ? <Skeleton className="mx-1 h-3 w-24 bg-muted-foreground/15" /> : null
  }

  // Goes on from the saved event as it is now, but for what somebody changed here.
  const takeChanges = () => {
    const newest = store.get(savedEventsAtom)?.events?.find(each => each.id === opened?.id)
    if (!newest) return
    if (!isEdited) setLines(newest.events.map(lineOf))
    if (!isRenamed) setTyped(null)
    setOpened(newest)
  }

  const send = async () => {
    if (opened) {
      if (!isRenamed && !isEdited) return
      await changeSaved(opened, { ...(isRenamed && { displayName }), ...(isEdited && { events }) })
      return
    }
    const added = await addSaved({ displayName, events })
    if (added) atEnd.current.onSaved?.(added)
  }

  const save = async () => {
    if (!canSave || saving) return
    setSaving(true)
    setProblem(undefined)
    try {
      await send()
      atEnd.current.onClose?.()
    } catch (err) {
      setSaving(false)
      const fallback = t`Couldn't save the event`
      const reason = errorReason(err)
      if (reason === 'SAVED_EVENT_NOT_FOUND') {
        toastRPCError(err, fallback)
        atEnd.current.onClose?.()
        return
      }
      if (reason === 'SAVED_EVENT_CHANGED') takeChanges()
      setProblem({ isName: reason === 'SAVED_EVENT_NAME_TAKEN', message: rpcErrorMessage(err, fallback) })
    }
  }

  const rename = (value: string) => {
    setTyped(value)
    if (problem?.isName) setProblem(undefined)
  }

  const full = limitReached(lines.length, maxItems(EVENTS), 'events')
  const where = opened ? usedIn(opened) : ''

  return (
    <form
      noValidate
      data-lost-on-reload
      aria-label={saved ? t`Change the saved event` : t`New saved event`}
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        // An input method has an Escape of its own, which only drops what it was composing.
        if (e.key !== 'Escape' || saving || isComposing(e)) return
        // A dashboard lets go of the tile that is being edited on one that reaches it.
        e.stopPropagation()
        onClose()
      }}
      className="my-1 space-y-2.5 border-border border-l-2 py-0.5 pl-3 text-xs"
    >
      <fieldset disabled={saving} aria-labelledby={`${id}-counts`} className="min-w-0 space-y-1.5">
        <p id={`${id}-counts`} className="pb-1 font-medium text-muted-foreground">
          <Trans>Counts when any of these happens</Trans>
        </p>
        {lines.length > 0 && (
          <ul className="space-y-1.5">
            {lines.map((line, i) => (
              <li key={line.id} className="flex items-start gap-2 max-sm:gap-1">
                <span className="flex h-9.5 w-4 shrink-0 items-center text-muted-foreground">
                  {i > 0 && <Trans>or</Trans>}
                </span>
                <EventQueryRow
                  filtersAtom={linesAtom}
                  entry={line}
                  events={projectEvents ?? []}
                  eventsLoaded={projectEvents !== null}
                  schema={schema}
                  schemaError={schemaError}
                  withProfile={false}
                  renderExtra={() => renderCount(events[i])}
                  unseen={unseen}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2 max-sm:gap-1">
          <span className="w-4 shrink-0 text-muted-foreground">{lines.length > 0 && <Trans>or</Trans>}</span>
          {full ? (
            <DisabledAddChip label={t`Event`} reason={full.reason} />
          ) : (
            <EventChip
              value=""
              onChange={kind => setLines(prev => [...prev, createEntry(kind)])}
              events={projectEvents ?? []}
              eventsLoaded={projectEvents !== null}
              schemaError={schemaError}
              unseen={unseen}
            />
          )}
        </div>
      </fieldset>

      {/* Room for what the count will say, so that what is below stays where it is. */}
      <div
        role="status"
        className={cn('space-y-0.5 text-muted-foreground tabular-nums', lines.length > 1 ? 'min-h-8.5' : 'min-h-4')}
      >
        {tooLong && <p>{tooLong}</p>}
        {isCounting && <Skeleton className="h-3 w-64 max-w-full bg-muted-foreground/15" />}
        {isCounted && counts && <Together counts={counts} />}
        {isComplete && preview.error && (
          <p>
            <Trans>Couldn't count it just now</Trans>
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex max-w-lg flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-name`} className="font-normal text-muted-foreground text-xs">
            <Trans>Name</Trans>
          </Label>
          <Input
            id={`${id}-name`}
            value={name}
            // No maxLength, which counts an emoji as two. Cutting what is still being composed would end the composing.
            onChange={({ target, nativeEvent }) =>
              rename((nativeEvent as InputEvent).isComposing ? target.value : cutName(target.value, NAME))
            }
            onCompositionEnd={e => rename(cutName(e.currentTarget.value, NAME))}
            autoFocus
            disabled={saving}
            aria-invalid={problem?.isName || undefined}
            aria-describedby={problem?.isName ? `${id}-problem` : undefined}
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
        <FieldError id={`${id}-problem`} className="text-xs">
          {problem?.message}
        </FieldError>
        {where && (
          <p key={where} className="text-muted-foreground">
            <Trans>Used in {where}. A change reaches every chart with it, the past included.</Trans>
          </p>
        )}
      </div>
    </form>
  )
}
