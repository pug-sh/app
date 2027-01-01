import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Bookmark, Check, ChevronDown, Plus, X } from 'lucide-react'
import { type ReactNode, startTransition, useId, useMemo, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventNameMeta, GetFilterSchemaResponse, PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { EventSchema } from '@/hooks/use-global-filter-schema'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { countsLabel } from '@/lib/chart-query-label'
import { getSeriesColor } from '@/lib/event-colors'
import { asName, isUnseen } from '@/lib/event-names'
import { compactNumber } from '@/lib/format'
import { i18n } from '@/lib/language'
import { isQueryable } from '@/lib/query-limits'
import { eventNamer, findSaved, isSavedKind, liveOnes, savedKind } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import { findEvents, findSavedEvents, fitOf, isSavedName, offersFor, savedFit } from './event-offers'

const getSchemaEmptyMessage = (schema: EventSchema | null, schemaError: string | null): string => {
  if (schemaError) return t`Failed to load`
  if (schema?.unseen) return t`Listed once the event comes in`
  if (schema) return t`No properties`
  return t`Loading...`
}

type PropertyPickerMode = { kind: 'pick' } | { kind: 'multi-select'; selected: ReadonlySet<string> }

type PickerGroup = {
  heading: string
  items: ReadonlyArray<{ label: string; onSelect: () => void }>
}

const PickerGroupItems = ({ group }: { group: PickerGroup }) => (
  <CommandGroup heading={group.heading}>
    {group.items.map(item => (
      <CommandItem key={item.label} value={item.label} onSelect={item.onSelect} className="text-xs py-1.5">
        <span className="truncate">{item.label}</span>
      </CommandItem>
    ))}
  </CommandGroup>
)

const queryable = (keys: PropertyKeyMeta[] = []) => keys.filter(({ name }) => isQueryable(name))

// There is no scrollbar, and nine rows end where the usual list does. A taller one shows that another group follows.
const FULL_ROWS = 9
const TALL_LIST = 'max-h-[min(21rem,calc(var(--available-height)-3rem))]'

export const PropertyPickerList = ({
  schema,
  schemaError,
  placeholder,
  mode,
  onSelect,
  leadingGroups = [],
  trailingGroup,
  withProfile = false,
}: {
  schema: EventSchema | null
  schemaError: string | null
  placeholder: string
  mode: PropertyPickerMode
  onSelect: (name: string, source: PropertySource) => void
  leadingGroups?: readonly PickerGroup[]
  // Listed after every property group, and always listed, so the picker states a missing schema itself.
  trailingGroup?: PickerGroup
  // Also offers what the project knows about people. Only a filter can use that: it says whose property it means, while
  // the rest of a chart sends a bare name, which the server looks for on the events.
  withProfile?: boolean
}) => {
  const selected = mode.kind === 'multi-select' ? mode.selected : null
  const autoKeys = queryable(schema?.autoPropertyKeys)
  const customKeys = queryable(schema?.customPropertyKeys)
  const profileKeys = withProfile ? queryable(schema?.profilePropertyKeys) : []
  const schemaMessage = getSchemaEmptyMessage(schema, schemaError)
  const hasOthers = leadingGroups.length > 0 || !!trailingGroup || autoKeys.length + profileKeys.length > 0
  const isFilled = leadingGroups.some(({ items }) => items.length >= FULL_ROWS)
  // Nothing has been counted of an event that hasn't come in.
  const countOf = ({ count }: PropertyKeyMeta) => (schema?.unseen ? null : compactNumber(count))

  return (
    <Command>
      <CommandInput placeholder={placeholder} className="text-xs" />
      <CommandList label={t`Suggestions`} className={isFilled ? TALL_LIST : undefined}>
        {/* cmdk draws its empty line only when no item matches, so the trailing group would hide the schema's state. */}
        {trailingGroup && !schema ? (
          <div className="py-4 text-center text-xs">{schemaMessage}</div>
        ) : (
          <CommandEmpty className="py-4 text-xs">{schemaMessage}</CommandEmpty>
        )}
        {leadingGroups.map(group => (
          <PickerGroupItems key={group.heading} group={group} />
        ))}
        {autoKeys.length > 0 && (
          <CommandGroup heading={t`System`}>
            {autoKeys.map(pk => (
              <CommandItem
                key={pk.name}
                value={pk.name}
                onSelect={() => onSelect(pk.name, PropertySource.AUTO)}
                className="text-xs py-1.5"
              >
                {selected && (
                  <Check className={cn('w-3 h-3 shrink-0', selected.has(pk.name) ? 'opacity-100' : 'opacity-0')} />
                )}
                <span translate="no" className="font-mono text-muted-foreground truncate">
                  {pk.name}
                </span>
                <span data-slot="command-shortcut" className="ml-auto text-xs text-faint tabular-nums shrink-0">
                  {countOf(pk)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {schema?.unseen && customKeys.length === 0 && hasOthers && (
          <CommandGroup heading={t`Custom`}>
            <div className="px-2 py-1.5 text-muted-foreground text-xs">{schemaMessage}</div>
          </CommandGroup>
        )}
        {customKeys.length > 0 && (
          <CommandGroup heading={schema?.unseen ? t({ message: 'Standard', context: 'properties' }) : t`Custom`}>
            {customKeys.map(pk => (
              <CommandItem
                key={pk.name}
                value={pk.name}
                onSelect={() => onSelect(pk.name, PropertySource.CUSTOM)}
                className="text-xs py-1.5"
              >
                {selected && (
                  <Check className={cn('w-3 h-3 shrink-0', selected.has(pk.name) ? 'opacity-100' : 'opacity-0')} />
                )}
                <span translate="no" className="truncate">
                  {pk.name}
                </span>
                <span data-slot="command-shortcut" className="ml-auto text-xs text-faint tabular-nums shrink-0">
                  {countOf(pk)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {profileKeys.length > 0 && (
          <CommandGroup heading={t`Profile`}>
            {profileKeys.map(pk => (
              <CommandItem
                key={pk.name}
                value={pk.name}
                onSelect={() => onSelect(pk.name, PropertySource.PROFILE)}
                className="text-xs py-1.5"
              >
                {selected && (
                  <Check className={cn('w-3 h-3 shrink-0', selected.has(pk.name) ? 'opacity-100' : 'opacity-0')} />
                )}
                <span translate="no">{pk.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {trailingGroup && <PickerGroupItems group={trailingGroup} />}
      </CommandList>
    </Command>
  )
}

// An event's dot in its colour, or a ring for one that hasn't come in.
const EventDot = ({ color, unseen = false }: { color?: string; unseen?: boolean }) =>
  unseen ? (
    <span className="-mx-px size-1.5 shrink-0 rounded-full border" style={{ borderColor: color }} />
  ) : (
    <span className="size-1 shrink-0 rounded-full" style={{ backgroundColor: color }} />
  )

// A saved event has a bookmark in place of the dot.
export const SavedMark = ({ color }: { color?: string }) => (
  <Bookmark className="size-2.5 shrink-0" style={{ color, fill: color }} />
)

const NO_SAVED: readonly SavedEvent[] = []

export const EventPopoverList = ({
  events,
  saved = NO_SAVED,
  value,
  anyLabel,
  loaded,
  schemaError,
  getEventColor,
  onSelect,
  offersUnseen = false,
  onNewSaved,
}: {
  events: EventNameMeta[]
  // The project's saved events, where one can be picked.
  saved?: readonly SavedEvent[]
  value?: string
  anyLabel?: string
  loaded: boolean
  schemaError: string | null
  getEventColor?: (eventName: string) => string
  onSelect: (name: string) => void
  // Whether a typed name can be picked before its event has come in. Not where the list is of what has happened.
  offersUnseen?: boolean
  // Makes a saved event, by the typed name where that is free. Left out where nobody can.
  onNewSaved?: (name: string) => void
}) => {
  const [search, setSearch] = useState('')
  const { alike, standard, ...typed } = offersFor(events, offersUnseen && loaded ? asName(search) : '')
  const savedFound = findSavedEvents(saved, search)
  const own = isSavedName(saved, search) ? undefined : typed.own
  const refusal = savedFound.length > 0 ? undefined : typed.refusal

  const getEmptyMessage = () => {
    if (schemaError) return t`Failed to load events`
    if (!loaded) return t`Loading event names...`
    if (events.length === 0) return t`No event names`
    return t`No events found`
  }

  const colorOf = (name: string) => getEventColor?.(name) ?? getSeriesColor(name).dot

  const eventRow = ({ name, count }: EventNameMeta) => (
    <CommandItem
      key={name}
      value={name}
      onSelect={() => onSelect(name)}
      data-checked={value === name}
      className="text-xs gap-1.5 py-1.5"
    >
      <EventDot color={colorOf(name)} />
      <span translate="no" className="flex-1 truncate">
        {name}
      </span>
      <span data-slot="command-shortcut" className="text-xs text-faint tabular-nums shrink-0">
        {compactNumber(count)}
      </span>
    </CommandItem>
  )

  const offerRow = (category: 'standard' | 'own', name: string, line: string) => (
    <CommandItem
      key={name}
      value={`new:${name}`}
      onSelect={() => {
        trackFeature({ featureId: 'events.pick_unseen', featureName: 'Pick an event before it comes in' }, { category })
        onSelect(name)
      }}
      className="items-start gap-1.5 py-1.5 text-xs"
    >
      <span className="flex h-4 items-center">
        <EventDot color={colorOf(name)} unseen={isUnseen(events, name)} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex gap-1.5">
          <span translate="no" className="flex-1 truncate">
            {name}
          </span>
          {isUnseen(events, name) && (
            <span data-slot="command-shortcut" className="shrink-0 text-faint">
              <Trans>none yet</Trans>
            </span>
          )}
        </span>
        <span className="block text-muted-foreground">{line}</span>
      </span>
    </CommandItem>
  )

  const savedRow = (each: SavedEvent) => {
    const kind = savedKind(each)
    const counts = countsLabel(each)
    return (
      <CommandItem
        key={kind}
        value={kind}
        onSelect={() => {
          trackFeature({ featureId: 'saved_events.pick', featureName: 'Pick a saved event' })
          onSelect(kind)
        }}
        data-checked={value === kind}
        title={t`Counts ${counts}`}
        className="text-xs gap-1.5 py-1.5"
      >
        <SavedMark color={colorOf(kind)} />
        <span translate="no" className="flex-1 truncate">
          {each.displayName}
        </span>
        {loaded && each.events.every(event => isUnseen(events, event.kind)) && (
          <span data-slot="command-shortcut" className="shrink-0 text-xs text-faint">
            <Trans>none yet</Trans>
          </span>
        )}
      </CommandItem>
    )
  }

  const anyFit = anyLabel ? fitOf(anyLabel, search) : 0
  const anyRow = anyFit > 0 && (
    <CommandItem
      key=""
      value={anyLabel}
      onSelect={() => onSelect('')}
      data-checked={value === ''}
      className="text-xs gap-1.5 py-1.5"
    >
      {anyLabel}
    </CommandItem>
  )
  const found = findEvents(events, search).filter(event => !alike.includes(event))
  const hasSaved = savedFound.length > 0
  // On top, unless a saved event fits the typed text better.
  const isAnyFirst = hasSaved && savedFound.every(each => savedFit(each, search) <= anyFit)
  const ownLine = own && isUnseen(events, own) ? t`Use this name before it comes in` : t`Use this name`

  // In the order they are drawn: Enter takes the first row there is.
  const groups: { heading?: string; rows: ReactNode[] }[] = [
    { rows: [isAnyFirst && anyRow].filter(Boolean) },
    { heading: t`Saved events`, rows: savedFound.map(savedRow) },
    { heading: t`Did you mean`, rows: alike.map(eventRow) },
    {
      heading: hasSaved ? t`Events` : undefined,
      rows: [!isAnyFirst && anyRow, ...found.map(eventRow)].filter(Boolean),
    },
    {
      heading: t`Standard events`,
      rows: standard.map(({ name, meaning }) => offerRow('standard', name, i18n._(meaning))),
    },
    { rows: own ? [offerRow('own', own, ownLine)] : [] },
  ]
  const isEmpty = groups.every(({ rows }) => rows.length === 0)
  const typedName = search.trim()
  const isTaken =
    isSavedName(saved, search) || events.some(({ name }) => name.toLowerCase() === typedName.toLowerCase())
  const newName = isTaken ? '' : typedName

  return (
    // It finds the rows itself, since cmdk would sort them all by how well they fit, and the typed name goes last.
    <Command shouldFilter={false}>
      <CommandInput
        value={search}
        onValueChange={setSearch}
        placeholder={offersUnseen ? t`Search or type a name...` : t`Search events...`}
        className="text-xs"
      />
      {/* The row that stays at the bottom must not lie over the one that the arrow keys pick. */}
      <CommandList label={t`Suggestions`} className={onNewSaved && 'scroll-pb-10'}>
        {groups.map(({ heading, rows }, i) =>
          rows.length > 0 ? (
            <CommandGroup key={i} heading={heading}>
              {rows}
            </CommandGroup>
          ) : null,
        )}
        {(refusal || isEmpty) && <div className="px-3 py-4 text-center text-xs">{refusal ?? getEmptyMessage()}</div>}
        {onNewSaved && loaded && (
          // Stays in sight below a long list.
          <CommandGroup className="sticky bottom-0 border-t bg-popover">
            <CommandItem value="saved:new" onSelect={() => onNewSaved(newName)} className="gap-1.5 py-1.5 text-xs">
              <Plus className="size-3 shrink-0" />
              <span className="min-w-0 truncate">
                {newName ? (
                  <Trans>
                    New saved event “<span translate="no">{newName}</span>”
                  </Trans>
                ) : (
                  <Trans>New saved event</Trans>
                )}
              </span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}

export const EventChip = ({
  label = t`event`,
  value,
  anyLabel,
  allowAnyEvent = false,
  onChange,
  clearable = true,
  events,
  eventsLoaded,
  schemaError,
  color,
  getEventColor,
  unseen,
  offersSaved = false,
  onNewSaved,
}: {
  // What stands before its name. Without one it is a word in a sentence.
  label?: string | null
  value: string
  // What an empty value says where it means any event. Without it, an empty value is the control that adds one.
  anyLabel?: string
  allowAnyEvent?: boolean
  onChange: (v: string) => void
  // Whether its button that empties it is there.
  clearable?: boolean
  events: EventNameMeta[]
  eventsLoaded: boolean
  schemaError: string | null
  color?: string
  getEventColor?: (eventName: string) => string
  // The events that haven't come in, by useUnseen, which say so. With it, even an empty one, people can pick such an
  // event. Left out where the page is about what has happened.
  unseen?: readonly string[]
  // Whether a saved event can be picked too: not every kind of chart takes one.
  offersSaved?: boolean
  // As EventPopoverList has it.
  onNewSaved?: (name: string) => void
}) => {
  const [open, setOpen] = useState(false)
  const isMissing = !!unseen?.includes(value)
  const isSaved = isSavedKind(value)
  const { events: savedEvents, failed } = useSavedEvents(offersSaved || isSaved)
  const savedOne = findSaved(value, savedEvents)
  const anyOptionLabel = allowAnyEvent ? (anyLabel ?? t`Any event`) : undefined
  const select = (name: string) => {
    setOpen(false)
    startTransition(() => onChange(name))
  }
  const makeSaved = (name: string) => {
    setOpen(false)
    startTransition(() => onNewSaved?.(name))
  }

  if (!value && !anyLabel) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          className={cn(
            'inline-flex items-center gap-1 border border-dashed border-border rounded-md px-2 h-7 text-xs',
            'text-muted-foreground hover:text-foreground hover:border-foreground/20 transition-colors',
            open && 'border-foreground/20 text-foreground',
          )}
        >
          <Plus className="w-3 h-3" />
          <Trans>Event</Trans>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <EventPopoverList
            events={events}
            anyLabel={anyOptionLabel}
            loaded={eventsLoaded}
            schemaError={schemaError}
            getEventColor={getEventColor}
            onSelect={select}
            offersUnseen={!!unseen}
            saved={offersSaved ? liveOnes(savedEvents) : undefined}
            onNewSaved={onNewSaved && makeSaved}
          />
        </PopoverContent>
      </Popover>
    )
  }

  const eventColor = color ?? getSeriesColor(value).dot
  const counts = savedOne ? countsLabel(savedOne) : ''
  const trigger = (
    <PopoverTrigger className="px-2 h-full min-w-0 flex items-center gap-1.5 hover:bg-muted/40 transition-colors">
      {value ? (
        <>
          {isSaved ? <SavedMark color={eventColor} /> : <EventDot color={eventColor} unseen={isMissing} />}
          {isSaved && !savedEvents && !failed ? (
            <Skeleton className="h-3 w-16" />
          ) : (
            <span translate="no" className="truncate" title={isSaved ? undefined : value}>
              {eventNamer(savedEvents)(value)}
            </span>
          )}
          {savedOne?.deleteTime && (
            <span className="shrink-0 text-muted-foreground">
              <Trans>deleted</Trans>
            </span>
          )}
          {isMissing && (
            <span className="shrink-0 text-muted-foreground">
              <Trans>none yet</Trans>
            </span>
          )}
        </>
      ) : (
        anyLabel
      )}
      {label ? null : <ChevronDown className="size-3 shrink-0 text-muted-foreground" />}
    </PopoverTrigger>
  )

  return (
    <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
      {label ? (
        <span className="px-2 shrink-0 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
          {label}
        </span>
      ) : null}
      <Popover open={open} onOpenChange={setOpen}>
        {isSaved ? (
          <Tooltip disabled={!counts}>
            <TooltipTrigger render={trigger} />
            <TooltipContent side="bottom" align="start">
              <span>
                <Trans>
                  Counts <span translate="no">{counts}</span>
                </Trans>
              </span>
            </TooltipContent>
          </Tooltip>
        ) : (
          trigger
        )}
        <PopoverContent align="start" className="w-64 p-0">
          <EventPopoverList
            events={events}
            value={value}
            anyLabel={anyOptionLabel}
            loaded={eventsLoaded}
            schemaError={schemaError}
            getEventColor={getEventColor}
            onSelect={select}
            offersUnseen={!!unseen}
            saved={offersSaved ? liveOnes(savedEvents) : undefined}
            onNewSaved={onNewSaved && makeSaved}
          />
        </PopoverContent>
      </Popover>
      {clearable ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
        >
          <X className="w-3 h-3" />
        </button>
      ) : null}
    </span>
  )
}

export const BreakdownChip = ({ property, onRemove }: { property: string; onRemove: () => void }) => (
  <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
    <span className="px-2 shrink-0 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
      <Trans>break by</Trans>
    </span>
    <span translate="no" className="px-2 h-full min-w-0 flex items-center font-mono">
      <span className="truncate" title={property}>
        {property}
      </span>
    </span>
    <button
      type="button"
      onClick={onRemove}
      className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
    >
      <X className="w-3 h-3" />
    </button>
  </span>
)

// An add control that can take nothing more, in its place and faint. It stays a focusable button, as OptionChip's
// disabled options do, so the reason shows on focus as well as hover, and a screen reader reads it as the description.
export const DisabledAddChip = ({ label, reason }: { label: string; reason: string }) => {
  const reasonId = useId()
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-disabled="true"
              aria-describedby={reasonId}
              className={cn(
                'inline-flex items-center gap-1 border border-dashed border-border rounded-md px-2 h-7 text-xs',
                'text-faint cursor-not-allowed',
              )}
            >
              <Plus className="w-3 h-3" />
              {label}
            </button>
          }
        />
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} hidden>
        {reason}
      </span>
    </>
  )
}

export const BreakdownBuilder = ({
  schema,
  schemaError,
  breakdowns,
  onAdd,
  onRemove,
  disabled,
}: {
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  breakdowns: ReadonlyArray<string>
  onAdd: (prop: string) => void
  onRemove: (prop: string) => void
  disabled?: { reason: string }
}) => {
  const [open, setOpen] = useState(false)
  const existing = useMemo(() => new Set(breakdowns), [breakdowns])

  if (disabled) {
    return <DisabledAddChip label={t`Breakdown`} reason={disabled.reason} />
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          'inline-flex items-center gap-1 border border-dashed border-border rounded-md px-2 h-7 text-xs',
          'text-muted-foreground hover:text-foreground hover:border-foreground/20 transition-colors',
          open && 'border-foreground/20 text-foreground',
        )}
      >
        <Plus className="w-3 h-3" />
        <Trans>Breakdown</Trans>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <PropertyPickerList
          schema={schema}
          schemaError={schemaError}
          placeholder={t`Break down by...`}
          mode={{ kind: 'multi-select', selected: existing }}
          onSelect={name => {
            if (existing.has(name)) {
              onRemove(name)
            } else {
              onAdd(name)
              setOpen(false)
            }
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
