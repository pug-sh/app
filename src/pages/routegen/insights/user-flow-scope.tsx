import { Trans } from '@lingui/react/macro'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterBuilder, FilterChip } from '@/components/event-filters'
import { useScopedSchema } from '@/components/event-filters/hooks'
import { EventChip } from '@/components/event-filters/pickers'
import { getSeriesColor } from '@/lib/event-colors'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import type { UserFlowScope } from './user-flow'

export const UserFlowScopeControls = ({
  scope,
  onChange,
  events,
  schemaError,
  unseen,
}: {
  scope: UserFlowScope
  onChange: (next: UserFlowScope) => void
  events: EventNameMeta[] | undefined
  schemaError: string | null
  unseen: readonly string[]
}) => {
  const eventsLoaded = events !== undefined
  const { schema: scopedSchema, schemaError: scopedSchemaError } = useScopedSchema(scope.kind)

  const addFilter = (filter: UserFlowScope['filters'][number]) => {
    onChange({ ...scope, filters: [...scope.filters, filter] })
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <EventChip
          value={scope.kind}
          onChange={kind => {
            const trimmed = kind.trim()
            // Filters are scoped to the event kind they were built against, so they only survive
            // a no-op change. Carrying them to a different kind would send property filters the
            // new event may not have, silently changing the result or failing validation.
            onChange({
              kind: trimmed,
              filters: trimmed === scope.kind.trim() ? scope.filters : [],
            })
          }}
          events={events ?? []}
          eventsLoaded={eventsLoaded}
          schemaError={schemaError}
          getEventColor={eventName => getSeriesColor(eventName).dot}
          unseen={unseen}
        />
        {scope.kind
          ? scope.filters.map((filter, index) => (
              <FilterChip
                key={`scope-filter-${index}`}
                filter={filter}
                onRemove={() => onChange({ ...scope, filters: scope.filters.filter((_, i) => i !== index) })}
                onUpdate={next =>
                  onChange({
                    ...scope,
                    filters: scope.filters.map((current, i) => (i === index ? next : current)),
                  })
                }
              />
            ))
          : null}
        {scope.kind ? (
          <FilterBuilder
            schema={scopedSchema}
            schemaError={scopedSchemaError}
            onAdd={addFilter}
            disabled={limitReached(scope.filters.length, QUERY_LIMITS.eventFilters, 'filters')}
          />
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        <Trans>Scope limits which events can become nodes. Leave empty to include all events.</Trans>
      </p>
    </div>
  )
}
