import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EventSchema } from '@/hooks/use-global-filter-schema'
import { sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { HowToSendIt } from './how-to-send-it'
import { sharedProperties } from './once-per'

type ListProps = {
  // The property that is picked, or none where a person counts once.
  value: string | undefined
  // The properties of each step's event. Null until all of them are known, or while one can't be loaded.
  kindSchemas: EventSchema[] | null
  kindError: string | null
}

// No property's name has a colon.
const PERSON = ':person'

const chipLabel = () => t({ message: 'Count once per', context: 'a name or "Person" follows' })
const personLabel = () => t({ message: 'Person', context: 'after "Count once per"' })

const Choice = ({
  value,
  keywords,
  picked,
  onPick,
  children,
}: {
  value: string
  keywords?: string[]
  picked: boolean
  onPick: () => void
  children: ReactNode
}) => (
  <CommandItem value={value} keywords={keywords} aria-checked={picked} onSelect={onPick} className="py-1.5 text-xs">
    <Check className={cn('size-3', !picked && 'opacity-0')} />
    {children}
  </CommandItem>
)

const MissingId = () => (
  <p className="px-3 py-1.5 text-xs text-muted-foreground">
    <Trans>Don't see one? Send the same ID with each of these events, and it shows up here.</Trans>
    {sentenceGap()}
    <HowToSendIt />
  </p>
)

const PropertyList = ({ value, kindSchemas, kindError, onPick }: ListProps & { onPick: (name?: string) => void }) => {
  const aboutId = useId()
  const { own, system, hasId } = sharedProperties(kindSchemas ?? [])

  // What the list says while it has nothing but the person.
  const unlisted = () => {
    if (kindError) return t`Failed to load`
    if (!kindSchemas) return t`Loading...`
    return kindSchemas.length === 0 ? t`Pick an event to start` : undefined
  }
  const reason = unlisted()

  // Nothing was sent yet with an event that hasn't come in, so its steps have the headings of the filters.
  const ownHeading = () => {
    if (!kindSchemas?.some(({ unseen }) => unseen)) return t`Sent with every step`
    return kindSchemas.every(({ unseen }) => unseen) ? t({ message: 'Standard', context: 'properties' }) : t`Custom`
  }

  const group = (heading: string, names: string[], className?: string) =>
    names.length > 0 && (
      <CommandGroup heading={heading}>
        {names.map(name => (
          <Choice key={name} value={name} picked={name === value} onPick={() => onPick(name)}>
            <span translate="no" className={cn('min-w-0 wrap-anywhere', className)}>
              {name}
            </span>
          </Choice>
        ))}
      </CommandGroup>
    )

  return (
    <>
      <p id={aboutId} className="px-3 pt-2.5 pb-1 text-xs text-muted-foreground">
        <Trans>
          A person counts once, however often they try. To count each try, pick the ID that all of its steps share.
        </Trans>
      </p>
      <Command label={chipLabel()} defaultValue={value ?? PERSON}>
        <CommandInput placeholder={t`Search properties...`} aria-describedby={aboutId} className="text-xs" />
        <CommandList label={t`Suggestions`}>
          <CommandGroup>
            <Choice value={PERSON} keywords={[personLabel()]} picked={!value} onPick={() => onPick()}>
              {personLabel()}
            </Choice>
          </CommandGroup>
          {reason && <p className="px-3 py-1.5 text-xs text-muted-foreground">{reason}</p>}
          {!reason && !hasId && <MissingId />}
          {!reason && hasId && (
            <CommandEmpty className="py-0 text-left">
              <MissingId />
            </CommandEmpty>
          )}
          {group(ownHeading(), own)}
          {group(t`System`, system, 'font-mono text-muted-foreground')}
        </CommandList>
      </Command>
    </>
  )
}

// Whether a funnel counts a person once, or once for each value of a property that all of its steps share.
export const CountOncePerChip = ({
  onChange,
  ...list
}: ListProps & { onChange: (property: string | undefined) => void }) => {
  const { value } = list
  const [open, setOpen] = useState(false)

  const pick = (property?: string) => {
    setOpen(false)
    if (property === value) return
    // Never which one: its name is the customer's.
    if (property) {
      trackFeature({ featureId: 'insights.count_once_per', featureName: 'Count a funnel once per property' })
    }
    onChange(property)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* A long name takes a second line on a phone, and the chip grows with it. */}
      <PopoverTrigger className="inline-flex min-h-7 max-w-full overflow-hidden rounded-md border border-border text-left text-xs transition-colors hover:bg-muted/40">
        <span className="flex shrink-0 items-center bg-muted/50 px-2 text-muted-foreground">{chipLabel()}</span>
        <span className="flex min-w-0 items-center px-2 py-1">
          {value ? (
            <span translate="no" className="min-w-0 wrap-anywhere font-mono">
              {value}
            </span>
          ) : (
            personLabel()
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--available-height) w-76 max-w-(--available-width) gap-0 overflow-hidden p-0"
      >
        <PropertyList {...list} onPick={pick} />
      </PopoverContent>
    </Popover>
  )
}
