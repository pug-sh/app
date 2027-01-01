import { t } from '@lingui/core/macro'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterBuilder, FilterChip } from '@/components/event-filters'
import { useScopedSchema } from '@/components/event-filters/hooks'
import { EventChip } from '@/components/event-filters/pickers'
import { getSeriesColor } from '@/lib/event-colors'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { EMPTY_ARRAY } from './constants'
import { isPicked, type UserFlowScope } from './user-flow'

export type FlowEvents = {
  events: EventNameMeta[] | undefined
  // The properties of any event.
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  // Those that haven't come in.
  unseen: readonly string[]
}

/** An event of a user flow and its filters, as chips in a row. */
export const UserFlowEvent = ({
  value,
  onChange,
  label,
  anyLabel,
  events,
  schema,
  schemaError,
  unseen,
}: {
  value: UserFlowScope
  onChange: (next: UserFlowScope) => void
  // What stands before its name. None in a sentence.
  label: string | null
  // What no event means where that is an answer too. Without it, the event is still to be picked.
  anyLabel?: string
} & FlowEvents) => {
  const { kind, filters } = value
  const own = useScopedSchema(kind)
  const has = kind ? own : { schema, schemaError }
  const setFilters = (next: UserFlowScope['filters']) => onChange({ ...value, filters: next })

  return (
    <>
      <EventChip
        label={label}
        value={kind}
        // One of any kind that its filters pick, as an assistant can ask for.
        anyLabel={anyLabel ?? (isPicked(value) ? t`Any event` : undefined)}
        allowAnyEvent={anyLabel !== undefined}
        clearable={false}
        onChange={name => {
          const picked = name.trim()
          // Filters are about the properties of their event, so another one starts without them.
          if (picked !== kind) onChange({ kind: picked, filters: [] })
        }}
        events={events ?? EMPTY_ARRAY}
        eventsLoaded={events !== undefined}
        schemaError={schemaError}
        getEventColor={name => getSeriesColor(name).dot}
        unseen={unseen}
      />
      {isPicked(value) ? (
        <>
          {filters.map((filter, index) => (
            <FilterChip
              key={`filter-${index}`}
              filter={filter}
              kindFilter={kind}
              onRemove={() => setFilters(filters.filter((_, i) => i !== index))}
              onUpdate={next => setFilters(filters.map((current, i) => (i === index ? next : current)))}
            />
          ))}
          <FilterBuilder
            schema={has.schema}
            schemaError={has.schemaError}
            kindFilter={kind}
            onAdd={filter => setFilters([...filters, filter])}
            disabled={limitReached(filters.length, QUERY_LIMITS.eventFilters, 'filters')}
          />
        </>
      ) : null}
    </>
  )
}
