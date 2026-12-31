import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterBuilder } from '@/components/event-filters/filter-builder'
import { FilterChip } from '@/components/event-filters/filter-chip'
import { useScopedSchema, useSuggestions } from '@/components/event-filters/hooks'
import { EventChip, EventPopoverList } from '@/components/event-filters/pickers'
import { ApplyFooter, SingleValueEditor } from '@/components/event-filters/value-editors'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { getSeriesColor } from '@/lib/event-colors'
import { i18n } from '@/lib/language'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { cn } from '@/lib/utils'
import {
  ensureFilterSchemaAtom,
  filterSchemaAtom,
  filterSchemaErrorAtom,
} from '@/pages/routegen/events/filter-schema.atoms'
import { asStored, type GoalChoice, type GoalType, pagePath, TYPE_LABELS } from './goal-event'

// The parts that pick something visitors do, for a form to lay out: its type, the page, button or event, and an event's
// filters.

export const nothingOf = (type: GoalType): GoalChoice => {
  if (type === 'page') return { type, path: '' }
  if (type === 'button') return { type, text: '' }
  return { type, entry: createEntry('') }
}

// Where the pages and the buttons to pick from come from.
const PICKS = {
  page: { property: '$pathname', source: PropertySource.AUTO, kind: 'page_view' },
  button: { property: 'text', source: PropertySource.CUSTOM, kind: 'click' },
}

// A form starts with a page, or with an event in a project that has sent no page views, such as an app's.
export const startType = (events: EventNameMeta[] = []): GoalType =>
  events.length > 0 && !events.some(({ name }) => name === PICKS.page.kind) ? 'event' : 'page'

export const ChoiceTypes = ({
  type: picked,
  autoFocus,
  onPick,
}: {
  type: GoalType
  autoFocus?: boolean
  // Called with another type only.
  onPick: (type: GoalType) => void
}) => (
  <div className="inline-flex rounded-lg border border-border p-0.5">
    {(['page', 'button', 'event'] as const).map(type => (
      <button
        key={type}
        type="button"
        aria-pressed={type === picked}
        autoFocus={autoFocus && type === picked}
        onClick={() => type !== picked && onPick(type)}
        className={cn(
          'rounded-md px-2 py-0.5 text-xs font-medium transition-colors',
          type === picked ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        {i18n._(TYPE_LABELS[type])}
      </button>
    ))}
  </div>
)

export const PickerButton = ({ children }: { children: ReactNode }) => (
  <PopoverTrigger render={<Button variant="outline" size="sm" className="max-w-full align-middle font-normal" />}>
    {children}
    <ChevronDown className="text-muted-foreground" />
  </PopoverTrigger>
)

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
      <PickerButton>{children}</PickerButton>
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

const EventPicker = ({
  entry,
  inSentence,
  unseen,
  onChange,
}: {
  entry: EventFilterEntry
  inSentence: boolean
  unseen?: readonly string[]
  onChange: (entry: EventFilterEntry) => void
}) => {
  const { kind, filters } = entry
  const events = useAtomValue(filterSchemaAtom)?.events
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  const ensureSchema = useSetAtom(ensureFilterSchemaAtom)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void ensureSchema()
  }, [ensureSchema])

  // Another event may not have the properties these filters name.
  const pick = (picked: string) => onChange({ ...entry, kind: picked, filters: picked === kind ? filters : [] })
  if (!inSentence) {
    return (
      <EventChip
        value={kind}
        onChange={pick}
        events={events ?? []}
        eventsLoaded={events !== undefined}
        schemaError={schemaError}
        unseen={unseen}
      />
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton>
        {kind ? (
          <>
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
            <span translate="no" className="truncate">
              {kind}
            </span>
          </>
        ) : (
          <Trans>Pick an event</Trans>
        )}
      </PickerButton>
      <PopoverContent align="start" className="w-64 p-0">
        <EventPopoverList
          events={events ?? []}
          value={kind}
          loaded={events !== undefined}
          schemaError={schemaError}
          onSelect={picked => {
            setOpen(false)
            pick(picked)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export const ChoicePicker = ({
  choice,
  inSentence = false,
  unseen,
  onPick,
}: {
  choice: GoalChoice
  // Whether it stands among words, where an event's picker looks like the other two. That is in an idea, which compares
  // people who were here already, so there it offers no event that hasn't come in.
  inSentence?: boolean
  // Its event, if that hasn't come in.
  unseen?: readonly string[]
  onPick: (choice: GoalChoice) => void
}) => {
  switch (choice.type) {
    case 'page':
      return (
        <SeenPicker key="page" type="page" value={choice.path} onPick={path => onPick({ type: 'page', path })}>
          {choice.path ? (
            <span translate="no" className="truncate font-mono text-xs">
              <TwemojiText>{pagePath(choice.path)}</TwemojiText>
            </span>
          ) : (
            <Trans>Pick a page</Trans>
          )}
        </SeenPicker>
      )
    case 'button':
      return (
        <SeenPicker key="button" type="button" value={choice.text} onPick={text => onPick({ type: 'button', text })}>
          {choice.text ? (
            <span translate="no" className="truncate">
              <TwemojiText>{choice.text}</TwemojiText>
            </span>
          ) : (
            <Trans>Pick a button</Trans>
          )}
        </SeenPicker>
      )
    case 'event':
      return (
        <EventPicker
          entry={choice.entry}
          inSentence={inSentence}
          unseen={unseen}
          onChange={entry => onPick({ type: 'event', entry })}
        />
      )
  }
}

const EventFilters = ({
  entry,
  onChange,
}: {
  entry: EventFilterEntry
  onChange: (entry: EventFilterEntry) => void
}) => {
  const { kind, filters } = entry
  const { schema, schemaError } = useScopedSchema(kind)

  return (
    <>
      {filters.map((filter, index) => (
        <FilterChip
          key={index}
          filter={filter}
          kindFilter={kind}
          onRemove={() => onChange({ ...entry, filters: filters.filter((_, i) => i !== index) })}
          onUpdate={next => onChange({ ...entry, filters: filters.map((each, i) => (i === index ? next : each)) })}
        />
      ))}
      <FilterBuilder
        schema={schema}
        schemaError={schemaError}
        kindFilter={kind}
        onAdd={filter => onChange({ ...entry, filters: [...filters, filter] })}
        disabled={limitReached(filters.length, QUERY_LIMITS.eventFilters, 'filters')}
        // It is about what visitors do, so the server refuses a filter that goes by who they are.
        withProfile={false}
      />
    </>
  )
}

// Nothing for a page or a button, which are what they are, nor before an event is picked.
export const ChoiceFilters = ({ choice, onPick }: { choice: GoalChoice; onPick: (choice: GoalChoice) => void }) =>
  choice.type === 'event' && choice.entry.kind ? (
    <EventFilters entry={choice.entry} onChange={entry => onPick({ type: 'event', entry })} />
  ) : null
