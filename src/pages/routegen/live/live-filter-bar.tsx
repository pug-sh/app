import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Globe, ListFilter, type LucideIcon, Monitor, Search, Smartphone, Tv, X } from 'lucide-react'
import { Fragment, type ReactNode, useState } from 'react'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import type { CountryCount, DeviceBreakdown, KindCount, VisitorDeviceType } from '@/components/live-map/live-visitors'
import { formatCountryName, LIVE_WINDOW_OPTIONS } from '@/components/live-map/live-visitors'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { chipActiveClass, chipIdleClass, chipTriggerClass } from '@/lib/chip-styles'
import { getSeriesColor } from '@/lib/event-colors'
import { compactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

// Derived, never re-spelled: the two unions are compared directly in the live page's filter, so a
// hand-written copy that drifted from VisitorDeviceType would silently match nothing.
export type DeviceFilter = 'all' | VisitorDeviceType

type Props = {
  windowMs: number
  onWindowChange: (ms: number) => void
  search: string
  onSearchChange: (value: string) => void
  kinds: KindCount[]
  selectedKinds: ReadonlySet<string>
  onToggleKind: (kind: string) => void
  onClearKinds: () => void
  device: DeviceFilter
  onDeviceChange: (device: DeviceFilter) => void
  devices: DeviceBreakdown
  countries: CountryCount[]
  selectedCountry: string | null
  onCountryChange: (country: string | null) => void
  includeBots: boolean
  onIncludeBotsChange: (includeBots: boolean) => void
  hasActiveFilters: boolean
  onClearAll: () => void
}

const KindFilter = ({
  kinds,
  selected,
  onToggle,
  onClear,
}: {
  kinds: KindCount[]
  selected: ReadonlySet<string>
  onToggle: (kind: string) => void
  onClear: () => void
}) => {
  const [open, setOpen] = useState(false)
  const count = selected.size
  const label = count === 0 ? t`All events` : plural(count, { one: '# event', other: '# events' })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(chipTriggerClass, count > 0 ? chipActiveClass : chipIdleClass)}>
        <ListFilter className="size-3" />
        {label}
        {count > 0 && (
          <span
            role="button"
            tabIndex={-1}
            onClick={e => {
              e.stopPropagation()
              onClear()
            }}
            className="text-faint hover:text-foreground"
          >
            <X className="size-3" />
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command>
          <CommandInput placeholder={t`Search events...`} className="text-xs" />
          <CommandList label={t`Suggestions`}>
            <CommandEmpty className="py-4 text-xs">
              <Trans>No events in this window</Trans>
            </CommandEmpty>
            <CommandGroup>
              {kinds.map(k => {
                const color = getSeriesColor(k.name).dot
                const isSelected = selected.has(k.name)
                return (
                  <CommandItem
                    key={k.name}
                    value={k.name}
                    onSelect={() => onToggle(k.name)}
                    className="gap-1.5 py-1.5 text-xs"
                  >
                    <Check className={cn('size-3 shrink-0', isSelected ? 'opacity-100' : 'opacity-0')} />
                    <span className="size-1 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                    <span translate="no" className="flex-1 truncate">
                      {k.name}
                    </span>
                    <span data-slot="command-shortcut" className="shrink-0 text-xs tabular-nums text-faint">
                      {compactNumber(k.count)}
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const CountryFilter = ({
  countries,
  selected,
  onChange,
}: {
  countries: CountryCount[]
  selected: string | null
  onChange: (country: string | null) => void
}) => {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(chipTriggerClass, selected ? chipActiveClass : chipIdleClass)}>
        <Globe className="size-3" />
        {selected ? formatCountryName(selected) : t`All countries`}
        {selected && (
          <span
            role="button"
            tabIndex={-1}
            onClick={e => {
              e.stopPropagation()
              onChange(null)
            }}
            className="text-faint hover:text-foreground"
          >
            <X className="size-3" />
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0">
        <Command>
          <CommandInput placeholder={t`Search countries...`} className="text-xs" />
          <CommandList label={t`Suggestions`}>
            <CommandEmpty className="py-4 text-xs">
              <Trans>No countries</Trans>
            </CommandEmpty>
            <CommandGroup>
              {countries.map(c => (
                <CommandItem
                  key={c.country}
                  value={formatCountryName(c.country)}
                  onSelect={() => {
                    onChange(selected === c.country ? null : c.country)
                    setOpen(false)
                  }}
                  className="gap-1.5 py-1.5 text-xs"
                >
                  <Check className={cn('size-3 shrink-0', selected === c.country ? 'opacity-100' : 'opacity-0')} />
                  <span className="flex-1 truncate">{formatCountryName(c.country)}</span>
                  <span data-slot="command-shortcut" className="shrink-0 text-xs tabular-nums text-faint">
                    {c.count}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// Declaration order is display order. The Record is the third place a new VisitorDeviceType has to
// be named, with deviceBreakdown and deviceTypeLabel, and the segment then renders on its own.
const DEVICE_SEGMENTS = {
  desktop: { icon: Monitor, always: true },
  mobile: { icon: Smartphone, always: true },
  // Only the native SDKs can identify a TV, so the segment stays out of a web-only project's bar.
  // Kept while it's the active filter, or clearing it needs the empty state's Clear link.
  tv: { icon: Tv, always: false },
} as const satisfies Record<VisitorDeviceType, { icon: LucideIcon; always: boolean }>

const DEVICE_ORDER = Object.keys(DEVICE_SEGMENTS) as VisitorDeviceType[]

const DeviceToggle = ({
  device,
  onChange,
  devices,
}: {
  device: DeviceFilter
  onChange: (device: DeviceFilter) => void
  devices: DeviceBreakdown
}) => {
  const segment = (value: DeviceFilter, content: ReactNode) => (
    <button
      type="button"
      onClick={() => onChange(value)}
      className={cn(
        'inline-flex h-full items-center gap-1 px-2 transition-colors',
        device === value ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {content}
    </button>
  )

  return (
    <span className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs">
      {segment('all', t`All`)}
      {DEVICE_ORDER.filter(type => DEVICE_SEGMENTS[type].always || devices[type] > 0 || device === type).map(type => {
        const Icon = DEVICE_SEGMENTS[type].icon
        return (
          <Fragment key={type}>
            <span className="h-full w-px bg-border" />
            {segment(
              type,
              <>
                <Icon className="size-3" />
                {devices[type]}
              </>,
            )}
          </Fragment>
        )
      })}
    </span>
  )
}

// Exported because with the filter bar hidden, the window is the one control that must stay reachable.
export const WindowToggle = ({ windowMs, onChange }: { windowMs: number; onChange: (ms: number) => void }) => (
  <span className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs">
    {LIVE_WINDOW_OPTIONS.map((ms, i) => {
      const minutes = ms / 60_000
      return (
        <span key={ms} className="inline-flex h-full items-center">
          {i > 0 && <span className="h-full w-px bg-border" />}
          <button
            type="button"
            onClick={() => onChange(ms)}
            className={cn(
              'inline-flex h-full items-center px-2 tabular-nums transition-colors',
              windowMs === ms ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t({ message: `${minutes}m`, context: 'where there is little room' })}
          </button>
        </span>
      )
    })}
  </span>
)

const LiveFilterBar = ({
  windowMs,
  onWindowChange,
  search,
  onSearchChange,
  kinds,
  selectedKinds,
  onToggleKind,
  onClearKinds,
  device,
  onDeviceChange,
  devices,
  countries,
  selectedCountry,
  onCountryChange,
  includeBots,
  onIncludeBotsChange,
  hasActiveFilters,
  onClearAll,
}: Props) => (
  <div className="flex flex-col gap-2 border-y border-border/30 bg-muted/20 px-3 py-2">
    <div className="flex items-center gap-2">
      <div className="relative flex-1">
        <Search className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2 size-3 text-faint" />
        <input
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          placeholder={t`Search person, event, page, location...`}
          className="h-7 w-full rounded-md border border-border bg-background/60 pr-2 pl-7 text-xs placeholder:text-faint focus:border-foreground/20 focus:outline-none"
        />
      </div>
      <IncludeBotsToggle includeBots={includeBots} onChange={onIncludeBotsChange} />
      <WindowToggle windowMs={windowMs} onChange={onWindowChange} />
    </div>
    <div className="flex flex-wrap items-center gap-1.5">
      <KindFilter kinds={kinds} selected={selectedKinds} onToggle={onToggleKind} onClear={onClearKinds} />
      <DeviceToggle device={device} onChange={onDeviceChange} devices={devices} />
      <CountryFilter countries={countries} selected={selectedCountry} onChange={onCountryChange} />
      {hasActiveFilters && (
        <button
          type="button"
          onClick={onClearAll}
          className="inline-flex h-7 items-center gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" /> <Trans>Clear</Trans>
        </button>
      )}
    </div>
  </div>
)

export default LiveFilterBar
