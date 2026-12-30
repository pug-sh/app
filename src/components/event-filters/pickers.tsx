import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Plus, X } from 'lucide-react'
import { startTransition, useId, useMemo, useState } from 'react'
import type { EventNameMeta, GetFilterSchemaResponse, PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { getSeriesColor } from '@/lib/event-colors'
import { compactNumber } from '@/lib/format'
import { PROPERTY_NAME, QUERY_LIMITS } from '@/lib/query-limits'
import { cn } from '@/lib/utils'

const getSchemaEmptyMessage = (schema: GetFilterSchemaResponse | null, schemaError: string | null): string => {
  if (schemaError) return t`Failed to load`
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

// Ingest takes any property name, but no query takes one too long or with a space in it, so no picker offers it.
const queryable = (keys: PropertyKeyMeta[] = []) =>
  keys.filter(({ name }) => PROPERTY_NAME.test(name) && name.length <= (QUERY_LIMITS.propertyLength ?? Infinity))

export const PropertyPickerList = ({
  schema,
  schemaError,
  placeholder,
  mode,
  onSelect,
  extraGroup,
  trailingGroup,
  withProfile = false,
}: {
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  placeholder: string
  mode: PropertyPickerMode
  onSelect: (name: string, source: PropertySource) => void
  extraGroup?: PickerGroup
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

  return (
    <Command>
      <CommandInput placeholder={placeholder} className="text-xs" />
      <CommandList label={t`Suggestions`}>
        {/* cmdk draws its empty line only when no item matches, so the trailing group would hide the schema's state. */}
        {trailingGroup && !schema ? (
          <div className="py-4 text-center text-xs">{schemaMessage}</div>
        ) : (
          <CommandEmpty className="py-4 text-xs">{schemaMessage}</CommandEmpty>
        )}
        {extraGroup && <PickerGroupItems group={extraGroup} />}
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
                  {compactNumber(pk.count)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {customKeys.length > 0 && (
          <CommandGroup heading={t`Custom`}>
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
                  {compactNumber(pk.count)}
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

export const EventPopoverList = ({
  events,
  value,
  anyLabel,
  loaded,
  schemaError,
  getEventColor,
  onSelect,
}: {
  events: EventNameMeta[]
  value?: string
  anyLabel?: string
  loaded: boolean
  schemaError: string | null
  getEventColor?: (eventName: string) => string
  onSelect: (name: string) => void
}) => {
  const getEmptyMessage = () => {
    if (schemaError) return t`Failed to load events`
    if (!loaded) return t`Loading event names...`
    if (events.length === 0) return t`No event names`
    return t`No events found`
  }

  return (
    <Command>
      <CommandInput placeholder={t`Search events...`} className="text-xs" />
      <CommandList label={t`Suggestions`}>
        <CommandEmpty className="py-4 text-xs">{getEmptyMessage()}</CommandEmpty>
        <CommandGroup>
          {anyLabel && (
            <CommandItem
              value={anyLabel}
              onSelect={() => onSelect('')}
              data-checked={value === ''}
              className="text-xs gap-1.5 py-1.5"
            >
              {anyLabel}
            </CommandItem>
          )}
          {events.map(ev => {
            const colors = getSeriesColor(ev.name)
            const customColor = getEventColor?.(ev.name)
            return (
              <CommandItem
                key={ev.name}
                value={ev.name}
                onSelect={() => onSelect(ev.name)}
                data-checked={value === ev.name}
                className="text-xs gap-1.5 py-1.5"
              >
                <span
                  className="w-1 h-1 rounded-full shrink-0"
                  style={{ backgroundColor: customColor ?? colors.dot }}
                />
                <span translate="no" className="flex-1 truncate">
                  {ev.name}
                </span>
                <span data-slot="command-shortcut" className="text-xs text-faint tabular-nums shrink-0">
                  {compactNumber(ev.count)}
                </span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

export const EventChip = ({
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
}: {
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
}) => {
  const [open, setOpen] = useState(false)
  const colors = value ? getSeriesColor(value) : undefined
  const anyOptionLabel = allowAnyEvent ? (anyLabel ?? t`Any event`) : undefined
  const select = (name: string) => {
    setOpen(false)
    startTransition(() => onChange(name))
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
          />
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
      <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
        <Trans>event</Trans>
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="px-2 h-full flex items-center gap-1.5 hover:bg-muted/40 transition-colors">
          {value ? (
            <>
              <span className="w-1 h-1 rounded-full shrink-0" style={{ backgroundColor: color ?? colors?.dot }} />
              <span translate="no">{value}</span>
            </>
          ) : (
            anyLabel
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <EventPopoverList
            events={events}
            value={value}
            anyLabel={anyOptionLabel}
            loaded={eventsLoaded}
            schemaError={schemaError}
            getEventColor={getEventColor}
            onSelect={select}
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
    <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
      <Trans>break by</Trans>
    </span>
    <span translate="no" className="px-2 h-full flex items-center font-mono">
      {property}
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
