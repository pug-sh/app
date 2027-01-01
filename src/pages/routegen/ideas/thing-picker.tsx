import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { getSeriesColor } from '@/lib/event-colors'
import {
  ensureFilterSchemaAtom,
  filterSchemaAtom,
  filterSchemaErrorAtom,
} from '@/pages/routegen/events/filter-schema.atoms'
import { PickerButton } from '../goals/choice-pickers'
import { hasWords, KindName, kindName } from './thing-name'

// An event in a list, by what people do and by its own name, which finds it too: whoever wrote the code looks for that.
export const EventItem = ({ kind, isPicked, onPick }: { kind: string; isPicked: boolean; onPick: () => void }) => (
  <CommandItem
    value={kind}
    keywords={[kindName(kind)]}
    onSelect={onPick}
    data-checked={isPicked}
    className="gap-1.5 py-1.5 text-xs"
  >
    <span className="size-1 shrink-0 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
    {/* Never cut, since two long names can differ only at the end. */}
    <span className="min-w-0 wrap-anywhere">
      <KindName kind={kind} />
    </span>
    {hasWords(kind) && (
      <span translate="no" className="min-w-0 flex-1 truncate text-muted-foreground">
        {kind}
      </span>
    )}
  </CommandItem>
)

// Only events that have come in: an idea is tested on the people who were here already.
export const ThingPicker = ({ kind, onPick }: { kind: string; onPick: (kind: string) => void }) => {
  const events = useAtomValue(filterSchemaAtom)?.events
  const failed = useAtomValue(filterSchemaErrorAtom)
  const ensureEvents = useSetAtom(ensureFilterSchemaAtom)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void ensureEvents()
  }, [ensureEvents])

  let empty = t`No events found`
  if (failed) empty = t`Failed to load events`
  else if (!events) empty = t`Loading event names...`
  else if (events.length === 0) empty = t`No event names`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PickerButton>
        {kind ? (
          <>
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
            <span key={kind} className="truncate">
              <KindName kind={kind} />
            </span>
          </>
        ) : (
          <Trans>Pick an event</Trans>
        )}
      </PickerButton>
      <PopoverContent align="start" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={t`Search...`} className="text-xs" />
          <CommandList label={t`Suggestions`}>
            <CommandEmpty className="py-4 text-xs">{empty}</CommandEmpty>
            <CommandGroup>
              {events?.map(({ name }) => (
                <EventItem
                  key={name}
                  kind={name}
                  isPicked={name === kind}
                  onPick={() => {
                    setOpen(false)
                    onPick(name)
                  }}
                />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
