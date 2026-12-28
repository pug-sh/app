import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isComposing } from '@/lib/composing'
import { supportedTimezones } from '@/lib/timezone'
import { cn } from '@/lib/utils'

// The picker's UTC is `''`, which the server stores as Etc/UTC; show it as "UTC".
export const zoneLabel = (value: string) => value || 'UTC'

export const TimezonePicker = ({
  id,
  value,
  detected,
  onChange,
  saving,
  invalid,
}: {
  id: string
  value: string
  detected: string
  onChange: (value: string) => void
  saving: boolean
  invalid: boolean
}) => {
  const [open, setOpen] = useState(false)
  const zones = useMemo(() => supportedTimezones(), [])

  // Rare engines without Intl.supportedValuesOf get free text, sent once it is finished rather than at every key.
  if (zones.length === 0) {
    return (
      <Input
        key={value}
        id={id}
        defaultValue={value}
        onBlur={e => onChange(e.target.value.trim())}
        onKeyDown={e => {
          if (e.key === 'Enter' && !isComposing(e)) e.currentTarget.blur()
        }}
        placeholder={zoneLabel('')}
        translate="no"
        readOnly={saving}
        aria-invalid={invalid}
        className="font-mono"
      />
    )
  }

  const select = (next: string) => {
    setOpen(false)
    onChange(next)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        className={cn(
          'flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors hover:bg-muted/40 dark:bg-input/30',
          invalid && 'border-destructive',
        )}
        disabled={saving}
        aria-invalid={invalid}
      >
        <span translate="no" className="truncate font-mono">
          {zoneLabel(value)}
        </span>
        {saving ? (
          <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) min-w-72 p-0">
        <Command>
          <CommandInput placeholder={t`Search timezones...`} className="text-xs" />
          <CommandList label={t`Suggestions`}>
            <CommandEmpty className="py-4 text-xs">
              <Trans>No timezone found</Trans>
            </CommandEmpty>
            <CommandGroup heading={t`Common`}>
              <CommandItem value="UTC" onSelect={() => select('')} className="text-xs py-1.5">
                <Check className={cn('w-3 h-3 shrink-0', value === '' ? 'opacity-100' : 'opacity-0')} />
                <span translate="no" className="font-mono">
                  {zoneLabel('')}
                </span>
              </CommandItem>
              {detected && detected !== 'UTC' && (
                <CommandItem
                  value={t`detected ${detected}`}
                  onSelect={() => select(detected)}
                  className="text-xs py-1.5"
                >
                  <Check className={cn('w-3 h-3 shrink-0', value === detected ? 'opacity-100' : 'opacity-0')} />
                  <span translate="no" className="font-mono">
                    {detected}
                  </span>
                  <span data-slot="command-shortcut" className="ml-auto text-xs text-faint shrink-0">
                    <Trans>detected</Trans>
                  </span>
                </CommandItem>
              )}
            </CommandGroup>
            <CommandGroup heading={t`All timezones`}>
              {zones.map(zone => (
                <CommandItem key={zone} value={zone} onSelect={() => select(zone)} className="text-xs py-1.5">
                  <Check className={cn('w-3 h-3 shrink-0', value === zone ? 'opacity-100' : 'opacity-0')} />
                  <span translate="no" className="font-mono truncate">
                    {zone}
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
