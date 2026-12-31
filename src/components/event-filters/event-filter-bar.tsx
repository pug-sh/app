import { t } from '@lingui/core/macro'
import type { PrimitiveAtom } from 'jotai'
import { useAtom } from 'jotai'
import { type ReactNode, useCallback } from 'react'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { createEntry } from '@/hooks/use-event-filters'
import { EventQueryRow } from './event-query-row'
import { DisabledAddChip, EventChip } from './pickers'

const EMPTY_EVENTS: EventNameMeta[] = []
const SERIES_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export const EventFilterBar = ({
  filtersAtom,
  events,
  schema,
  schemaError,
  showLetters,
  rowNames,
  anyEvent = false,
  allowAnyEvent = false,
  onlyRow = false,
  seriesColors,
  renderRowExtra,
  maxEvents,
  capReason,
  getEventColor,
  unseen,
  offersSaved,
  extraRows,
  addActions,
}: {
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  events?: EventNameMeta[]
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  showLetters?: boolean
  // What each row is for, in a chart that needs them all: such a row can lose its event, but it stays.
  rowNames?: string[]
  // Whether filters alone ask about any event. Without it, a row with only those still waits for its event.
  anyEvent?: boolean
  allowAnyEvent?: boolean
  // Whether the chart has one row and no other: it stays when its event goes, and asks about any then.
  onlyRow?: boolean
  seriesColors?: { dot: string }[]
  renderRowExtra?: (
    entry: EventFilterEntry,
    schema: GetFilterSchemaResponse | null,
    schemaError: string | null,
  ) => React.ReactNode
  maxEvents?: number
  // Why "+ Event" is off at maxEvents. Without one the control is hidden there, for a chart whose fixed number
  // of events is its shape.
  capReason?: string
  getEventColor?: (eventName: string) => string
  // As EventChip has it.
  unseen?: readonly string[]
  offersSaved?: boolean
  extraRows?: ReactNode
  addActions?: ReactNode
}) => {
  const [entries, setEntries] = useAtom(filtersAtom)
  const safeEvents = events ?? EMPTY_EVENTS
  const eventsLoaded = events !== undefined
  const canAdd = maxEvents === undefined || entries.length < maxEvents

  const addEvent = useCallback(
    (kind: string) => {
      const trimmed = kind.trim()
      if (!trimmed && !allowAnyEvent) return
      setEntries(prev => [...prev, createEntry(trimmed)])
    },
    [allowAnyEvent, setEntries],
  )

  let addControl: ReactNode = null
  if (canAdd) {
    addControl = (
      <EventChip
        value=""
        allowAnyEvent={allowAnyEvent}
        onChange={addEvent}
        events={safeEvents}
        eventsLoaded={eventsLoaded}
        schemaError={schemaError}
        getEventColor={getEventColor}
        unseen={unseen}
        offersSaved={offersSaved}
      />
    )
  } else if (capReason) {
    addControl = <DisabledAddChip label={t`Event`} reason={capReason} />
  }

  return (
    <div className="flex flex-col gap-1.5">
      {entries.map((entry, i) => (
        <EventQueryRow
          key={entry.id}
          filtersAtom={filtersAtom}
          entry={entry}
          events={safeEvents}
          eventsLoaded={eventsLoaded}
          schema={schema}
          schemaError={schemaError}
          letter={showLetters ? SERIES_LETTERS[i] : undefined}
          rowName={rowNames?.[i]}
          anyEvent={allowAnyEvent || onlyRow || (anyEvent && entry.filters.length > 0)}
          allowAnyEvent={allowAnyEvent}
          onlyRow={onlyRow}
          color={showLetters && seriesColors ? seriesColors[i % seriesColors.length]?.dot : undefined}
          renderExtra={renderRowExtra}
          getEventColor={getEventColor}
          unseen={unseen}
          offersSaved={offersSaved}
        />
      ))}
      {extraRows}
      {(addControl || addActions) && (
        <div className="flex items-center gap-2">
          {showLetters && entries.length > 0 && <span className="w-7" />}
          {addControl}
          {addActions}
        </div>
      )}
    </div>
  )
}
