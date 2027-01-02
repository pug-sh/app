import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import BusyLabel from '@/components/busy-label'
import { EventPopoverList, PropertyPickerList, SavedMark } from '@/components/event-filters/pickers'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isComposing } from '@/lib/composing'
import { getSeriesColor } from '@/lib/event-colors'
import { sentenceGap } from '@/lib/intl'
import { eventNamer, isSavedKind, liveOnes, nameUnlisted } from '@/lib/saved-events'
import { bringIntoView } from './bring-into-view'
import type { Incoming } from './copy.atoms'
import { choicesFor, type Match, nameKey, type UsedName } from './names'

const kindLabel = (kind: UsedName['kind']) => {
  if (kind === 'event') return t`event`
  return kind === 'property' ? t`property` : t`profile`
}

const EventMark = ({ kind }: { kind: string }) => {
  const color = getSeriesColor(kind).dot
  if (isSavedKind(kind)) return <SavedMark color={color} />
  return <span className="size-1 shrink-0 rounded-full" style={{ backgroundColor: color }} />
}

const removeLabel = (name: string) => t`Remove ${name}`

const NameRow = ({
  used,
  match,
  schema,
  saved,
  onMatch,
}: {
  used: UsedName
  match: Match | undefined
  schema: GetFilterSchemaResponse
  saved: Incoming['saved']
  onMatch: (match: Match | undefined) => void
}) => {
  const [open, setOpen] = useState(false)
  const id = useId()
  const pick = (name: string, source: PropertySource) => {
    setOpen(false)
    onMatch({ name, source })
  }
  const isSaved = isSavedKind(used.name)
  const name = used.label ?? nameUnlisted(used.name)
  const picked = match && eventNamer(saved)(match.name)
  const undo = isSaved && picked ? removeLabel(picked) : t`Keep ${name}`
  return (
    <tr className="border-b border-border/50 transition-colors hover:bg-muted/40">
      <th scope="row" id={`${id}-name`} translate="no" className="break-all py-1.5 pr-4 text-left font-normal">
        {name}
      </th>
      <td className="py-1.5">
        <div className="flex h-7 w-fit max-w-full items-center overflow-hidden rounded-md border border-border text-xs dark:border-foreground/15">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              id={`${id}-pick`}
              aria-labelledby={`${id}-name ${id}-pick`}
              className="flex h-full min-w-0 items-center transition-colors hover:bg-muted/40 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring/50"
            >
              <span className="flex h-full shrink-0 items-center bg-muted/50 px-2 text-muted-foreground dark:bg-muted">
                {kindLabel(used.kind)}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 px-2">
                {match && used.kind === 'event' ? <EventMark kind={match.name} /> : null}
                {picked ? (
                  <span translate="no" className="truncate">
                    {picked}
                  </span>
                ) : (
                  <span className="truncate text-muted-foreground">
                    {isSaved ? t`Pick an event` : t`Keep the name`}
                  </span>
                )}
              </span>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              {used.kind === 'event' ? (
                <EventPopoverList
                  events={schema.events}
                  saved={isSaved ? liveOnes(saved) : undefined}
                  value={match?.name ?? ''}
                  loaded
                  schemaError={null}
                  // Another project's saved event can't be kept, so here it may be one that is still to come.
                  offersUnseen={isSaved}
                  onSelect={event => pick(event, PropertySource.UNSPECIFIED)}
                />
              ) : (
                <PropertyPickerList
                  schema={choicesFor(used, schema)}
                  schemaError={null}
                  placeholder={t`Search properties...`}
                  mode={{ kind: 'pick' }}
                  withProfile
                  onSelect={pick}
                />
              )}
            </PopoverContent>
          </Popover>
          {match ? (
            <button
              type="button"
              aria-label={undo}
              title={undo}
              onClick={() => onMatch(undefined)}
              className="flex h-full items-center px-1.5 text-faint transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring/50"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  )
}

// What came in from another project or a file, before it is added: what to use for the names this project lacks.
export const IncomingPanel = ({
  incoming,
  onChange,
  label,
  title,
  action,
  disabled = false,
  busy = false,
  onAdd,
  onCancel,
}: {
  incoming: Incoming
  onChange: (incoming: Incoming) => void
  label: string
  title: ReactNode
  action: string
  disabled?: boolean
  busy?: boolean
  onAdd: () => void
  onCancel: () => void
}) => {
  const { missing, matches, schema, saved } = incoming
  const match = (used: UsedName, found: Match | undefined) => {
    const next = new Map(matches)
    if (found) next.set(nameKey(used), found)
    else next.delete(nameKey(used))
    onChange({ ...incoming, matches: next })
  }

  // It opens above whatever was on screen.
  const panelRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
    bringIntoView(panel, 'nearest')
  }, [])

  // Scrolled to, it stops below the floating edit bar.
  return (
    <form
      ref={panelRef}
      tabIndex={-1}
      aria-label={label}
      data-keeps-tile
      data-lost-on-reload
      className="flex scroll-mt-40 flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm outline-hidden md:scroll-mt-20 dark:border-foreground/15"
      onSubmit={event => {
        event.preventDefault()
        if (!busy && !disabled) onAdd()
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || busy || isComposing(event)) return
        // On the board, it would let go of the selected tile too.
        event.stopPropagation()
        onCancel()
      }}
    >
      {title}
      {schema && missing.length > 0 ? (
        <div className="min-w-0 basis-full space-y-3">
          <p className="max-w-2xl text-muted-foreground">
            {plural(missing.length, {
              one: "# name used here isn't in this project.",
              other: "# names used here aren't in this project.",
            })}
            {sentenceGap()}
            {missing.every(({ name }) => isSavedKind(name)) ? (
              <Trans>Pick what to use instead. A chart without one draws nothing.</Trans>
            ) : (
              <Trans>
                Pick what to use instead. If you keep a name, its charts may stay empty until the project sends it.
              </Trans>
            )}
          </p>
          <table className="w-full max-w-2xl table-fixed">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground text-xs uppercase tracking-wider">
                <th className="w-2/5 py-2 pr-4 font-medium">
                  <Trans>Original name</Trans>
                </th>
                <th className="py-2 font-medium">
                  <Trans>In this project</Trans>
                </th>
              </tr>
            </thead>
            <tbody>
              {missing.map(used => (
                <NameRow
                  key={nameKey(used)}
                  used={used}
                  match={matches.get(nameKey(used))}
                  schema={schema}
                  saved={saved}
                  onMatch={found => match(used, found)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={busy || disabled}
          focusableWhenDisabled
          className="aria-disabled:opacity-50"
        >
          <BusyLabel busy={busy}>{action}</BusyLabel>
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </form>
  )
}
