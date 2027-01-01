import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { PrimitiveAtom } from 'jotai'
import { useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import { memo, type ReactNode, useCallback } from 'react'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { FilterBuilder } from './filter-builder'
import { FilterChip } from './filter-chip'
import type { ActiveFilter } from './filter-model'
import { useScopedSchema } from './hooks'
import { EventChip } from './pickers'

// A row's filters and property belong to its event, so another one starts without them.
const withKind = (entry: EventFilterEntry, kind: string) => ({
  ...entry,
  kind,
  filters: [],
  aggregationProperty: '',
  perKind: undefined,
})

export const EventQueryRow = memo(
  ({
    filtersAtom,
    entry,
    events,
    eventsLoaded,
    schema,
    schemaError,
    letter,
    rowName,
    color,
    anyEvent = false,
    allowAnyEvent = false,
    onlyRow = false,
    withProfile = true,
    dates,
    renderExtra,
    getEventColor,
    unseen,
    offersSaved,
    onNewSaved,
  }: {
    filtersAtom: PrimitiveAtom<EventFilterEntry[]>
    entry: EventFilterEntry
    events: EventNameMeta[]
    eventsLoaded: boolean
    schema: GetFilterSchemaResponse | null
    schemaError: string | null
    letter?: string
    // What the row is for, in a chart that can't do without it.
    rowName?: string
    color?: string
    // Whether an entry without a kind asks about any event. Without it, one still waits for its event.
    anyEvent?: boolean
    allowAnyEvent?: boolean
    // Whether its chart has no other row, so clearing it leaves it there.
    onlyRow?: boolean
    // Off for an event that counts whoever did it, such as what an ad cost: it has no person to filter by.
    withProfile?: boolean
    // Drawn after the event, where it has dates of its own.
    dates?: ReactNode
    renderExtra?: (
      entry: EventFilterEntry,
      schema: GetFilterSchemaResponse | null,
      schemaError: string | null,
    ) => ReactNode
    getEventColor?: (eventName: string) => string
    unseen?: readonly string[]
    offersSaved?: boolean
    // Makes a saved event from the row.
    onNewSaved?: (name: string, entry: EventFilterEntry) => void
  }) => {
    const setEntries = useSetAtom(filtersAtom)
    const {
      schema: scopedSchema,
      schemaError: scopedSchemaError,
      retry: retryScopedSchema,
    } = useScopedSchema(entry.kind)
    const resolvedSchema = entry.kind ? scopedSchema : schema
    const resolvedSchemaError = entry.kind ? scopedSchemaError : schemaError
    const { id: entryId } = entry
    const stays = onlyRow || !!rowName
    const isClear = onlyRow && !entry.kind && entry.filters.length === 0

    const clearRow = useCallback(() => {
      if (stays) {
        setEntries(prev => prev.map(e => (e.id === entryId ? withKind(e, '') : e)))
      } else {
        setEntries(prev => prev.filter(e => e.id !== entryId))
      }
    }, [entryId, stays, setEntries])

    const onUpdateKind = useCallback(
      (kind: string) => {
        const trimmed = kind.trim()
        // No name is Any event where the list offers it. Elsewhere it comes from the button that clears the event.
        if (!trimmed && !allowAnyEvent) {
          clearRow()
          return
        }
        // The same event picked again keeps its filters and property, and Any event becomes one line.
        const pick = (e: EventFilterEntry) => (e.kind === trimmed ? { ...e, perKind: undefined } : withKind(e, trimmed))
        setEntries(prev => prev.map(e => (e.id === entryId ? pick(e) : e)))
      },
      [allowAnyEvent, entryId, clearRow, setEntries],
    )

    const onAddFilter = useCallback(
      (filter: ActiveFilter) => {
        setEntries(prev => prev.map(e => (e.id === entryId ? { ...e, filters: [...e.filters, filter] } : e)))
      },
      [entryId, setEntries],
    )

    const onRemoveFilter = useCallback(
      (filterIdx: number) => {
        setEntries(prev =>
          prev.map(e => (e.id === entryId ? { ...e, filters: e.filters.filter((_, fi) => fi !== filterIdx) } : e)),
        )
      },
      [entryId, setEntries],
    )

    const onUpdateFilter = useCallback(
      (filterIdx: number, filter: ActiveFilter) => {
        setEntries(prev =>
          prev.map(e =>
            e.id === entryId ? { ...e, filters: e.filters.map((f, fi) => (fi === filterIdx ? filter : f)) } : e,
          ),
        )
      },
      [entryId, setEntries],
    )

    return (
      <div className="flex items-center gap-2">
        <div className="inline-flex min-w-0 items-center gap-2 flex-wrap rounded-md border border-border/60 bg-muted/20 px-2 py-1">
          {letter && (
            <span className="flex items-center gap-1.5">
              {color && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />}
              <span className="text-xs font-medium text-muted-foreground w-3">{letter}</span>
            </span>
          )}
          {rowName && <span className="min-w-16 text-xs font-medium text-muted-foreground">{rowName}</span>}
          <EventChip
            value={entry.kind}
            anyLabel={anyEvent ? t`Any event` : undefined}
            allowAnyEvent={allowAnyEvent}
            onChange={onUpdateKind}
            clearable={!isClear && !allowAnyEvent}
            events={events}
            eventsLoaded={eventsLoaded}
            schemaError={resolvedSchemaError}
            color={color}
            getEventColor={getEventColor}
            unseen={unseen}
            offersSaved={offersSaved}
            onNewSaved={onNewSaved && (name => onNewSaved(name, entry))}
          />
          {dates}
          {(entry.kind || anyEvent) && (
            <>
              {entry.filters.map((f, fi) => (
                <FilterChip
                  key={fi}
                  filter={f}
                  kindFilter={entry.kind}
                  onRemove={() => onRemoveFilter(fi)}
                  onUpdate={next => onUpdateFilter(fi, next)}
                />
              ))}
              <FilterBuilder
                schema={resolvedSchema}
                schemaError={resolvedSchemaError}
                onAdd={onAddFilter}
                kindFilter={entry.kind}
                disabled={limitReached(entry.filters.length, QUERY_LIMITS.eventFilters, 'filters')}
                withProfile={withProfile}
              />
              {scopedSchemaError && (
                <button
                  type="button"
                  onClick={retryScopedSchema}
                  title={scopedSchemaError}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Trans>retry schema</Trans>
                </button>
              )}
              {renderExtra?.(entry, resolvedSchema, resolvedSchemaError)}
            </>
          )}
        </div>
        {!rowName && !isClear && (
          <button
            type="button"
            onClick={clearRow}
            className="self-center p-1 rounded text-faint hover:text-foreground hover:bg-muted/50 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    )
  },
)
