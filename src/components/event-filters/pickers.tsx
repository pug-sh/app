import { Check, Plus, X } from 'lucide-react'
import { startTransition, useId, useMemo, useState } from 'react'
import type { EventNameMeta, GetFilterSchemaResponse, PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { getSeriesColor } from '@/lib/event-colors'
import { compactNumber } from '@/lib/format'
import { QUERY_LIMITS } from '@/lib/query-limits'
import { cn } from '@/lib/utils'

const getSchemaEmptyMessage = (schema: GetFilterSchemaResponse | null, schemaError: string | null): string => {
  if (schemaError) return 'Failed to load'
  if (schema) return 'No properties'
  return 'Loading...'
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

// Ingest takes a property name of any length, but no query takes one past the limit, so no picker offers it. A
// name longer in UTF-16 units can still fit: the server counts characters.
const queryable = (keys: PropertyKeyMeta[] = []) => {
  const max = QUERY_LIMITS.propertyLength
  if (max === undefined) return keys
  return keys.filter(key => key.name.length <= max || Array.from(key.name).length <= max)
}

export const PropertyPickerList = ({
  schema,
  schemaError,
  placeholder,
  mode,
  onSelect,
  extraGroup,
  trailingGroup,
}: {
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  placeholder: string
  mode: PropertyPickerMode
  onSelect: (name: string, source: PropertySource) => void
  extraGroup?: PickerGroup
  // Listed after every property group, and always listed, so the picker states a missing schema itself.
  trailingGroup?: PickerGroup
}) => {
  const selected = mode.kind === 'multi-select' ? mode.selected : null
  const autoKeys = queryable(schema?.autoPropertyKeys)
  const customKeys = queryable(schema?.customPropertyKeys)
  const profileKeys = queryable(schema?.profilePropertyKeys)
  const schemaMessage = getSchemaEmptyMessage(schema, schemaError)

  return (
    <Command>
      <CommandInput placeholder={placeholder} className="text-xs" />
      <CommandList>
        {/* cmdk draws its empty line only when no item matches, so the trailing group would hide the schema's state. */}
        {trailingGroup && !schema ? (
          <div className="py-4 text-center text-xs">{schemaMessage}</div>
        ) : (
          <CommandEmpty className="py-4 text-xs">{schemaMessage}</CommandEmpty>
        )}
        {extraGroup && <PickerGroupItems group={extraGroup} />}
        {autoKeys.length > 0 && (
          <CommandGroup heading="System">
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
                <span className="font-mono text-muted-foreground truncate">{pk.name}</span>
                <span data-slot="command-shortcut" className="ml-auto text-xs text-faint tabular-nums shrink-0">
                  {compactNumber(pk.count)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {customKeys.length > 0 && (
          <CommandGroup heading="Custom">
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
                <span className="truncate">{pk.name}</span>
                <span data-slot="command-shortcut" className="ml-auto text-xs text-faint tabular-nums shrink-0">
                  {compactNumber(pk.count)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {profileKeys.length > 0 && (
          <CommandGroup heading="Profile">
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
                {pk.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {trailingGroup && <PickerGroupItems group={trailingGroup} />}
      </CommandList>
    </Command>
  )
}

const EventPopoverList = ({
  events,
  value,
  loaded,
  schemaError,
  getEventColor,
  onSelect,
}: {
  events: EventNameMeta[]
  value: string
  loaded: boolean
  schemaError: string | null
  getEventColor?: (eventName: string) => string
  onSelect: (name: string) => void
}) => {
  const getEmptyMessage = () => {
    if (schemaError) return 'Failed to load events'
    if (!loaded) return 'Loading event names...'
    if (events.length === 0) return 'No event names'
    return 'No events found'
  }

  return (
    <Command>
      <CommandInput placeholder="Search events..." className="text-xs" />
      <CommandList>
        <CommandEmpty className="py-4 text-xs">{getEmptyMessage()}</CommandEmpty>
        <CommandGroup>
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
                <span className="flex-1 truncate">{ev.name}</span>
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
  onChange,
  events,
  eventsLoaded,
  schemaError,
  color,
  getEventColor,
}: {
  value: string
  onChange: (v: string) => void
  events: EventNameMeta[]
  eventsLoaded: boolean
  schemaError: string | null
  color?: string
  getEventColor?: (eventName: string) => string
}) => {
  const [open, setOpen] = useState(false)
  const colors = value ? getSeriesColor(value) : undefined

  if (!value) {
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
          Event
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <EventPopoverList
            events={events}
            value={value}
            loaded={eventsLoaded}
            schemaError={schemaError}
            getEventColor={getEventColor}
            onSelect={name => {
              setOpen(false)
              startTransition(() => onChange(name))
            }}
          />
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
      <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">event</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="px-2 h-full flex items-center gap-1.5 hover:bg-muted/40 transition-colors">
          <span className="w-1 h-1 rounded-full shrink-0" style={{ backgroundColor: color ?? colors?.dot }} />
          {value}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <EventPopoverList
            events={events}
            value={value}
            loaded={eventsLoaded}
            schemaError={schemaError}
            getEventColor={getEventColor}
            onSelect={name => {
              setOpen(false)
              startTransition(() => onChange(name))
            }}
          />
        </PopoverContent>
      </Popover>
      <button
        type="button"
        onClick={() => onChange('')}
        className="px-1.5 h-full flex items-center text-faint hover:text-foreground hover:bg-muted/40 transition-colors"
      >
        <X className="w-3 h-3" />
      </button>
    </span>
  )
}

export const BreakdownChip = ({ property, onRemove }: { property: string; onRemove: () => void }) => (
  <span className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7">
    <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">break by</span>
    <span className="px-2 h-full flex items-center font-mono">{property}</span>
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
    return <DisabledAddChip label="Breakdown" reason={disabled.reason} />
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
        Breakdown
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <PropertyPickerList
          schema={schema}
          schemaError={schemaError}
          placeholder="Break down by..."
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
