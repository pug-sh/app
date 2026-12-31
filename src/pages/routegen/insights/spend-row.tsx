import { t } from '@lingui/core/macro'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventQueryRow } from '@/components/event-filters/event-query-row'
import { EMPTY_ARRAY } from './constants'
import { RowAggregationPropertyPicker } from './controls'
import { InsightPropertyChip } from './property-chip'
import { type RetentionOptionsController, spendProperty } from './retention-options'

/** The row with the event a sum is divided by, and which of its properties stands for each breakdown. */
export const SpendRow = ({
  retention: { options, update, spendAtom },
  breakdowns,
  events,
  schema,
  schemaError,
  getEventColor,
  unseen,
}: {
  retention: RetentionOptionsController
  breakdowns: string[]
  events: EventNameMeta[] | undefined
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  getEventColor: (eventName: string) => string
  unseen: readonly string[]
}) => (
  <EventQueryRow
    filtersAtom={spendAtom}
    entry={options.spend}
    events={events ?? EMPTY_ARRAY}
    eventsLoaded={!!events}
    schema={schema}
    schemaError={schemaError}
    rowName={t`Divided by`}
    anyEvent={options.spend.filters.length > 0}
    withProfile={false}
    getEventColor={getEventColor}
    unseen={unseen}
    renderExtra={(spend, rowSchema, rowSchemaError) => (
      <>
        <RowAggregationPropertyPicker
          label={t`sum of`}
          entryId={spend.id}
          filtersAtom={spendAtom}
          schema={rowSchema}
          schemaError={rowSchemaError}
          setAggregationProperty={(_, aggregationProperty) => update({ spend: { ...spend, aggregationProperty } })}
        />
        {breakdowns.map(breakdown => (
          <InsightPropertyChip
            key={breakdown}
            label={
              <span translate="no" className="font-mono">
                {breakdown} =
              </span>
            }
            value={spendProperty(options, breakdown)}
            placeholder={t`Select property`}
            schema={rowSchema}
            schemaError={rowSchemaError}
            onSelect={property => update({ spendProperties: { ...options.spendProperties, [breakdown]: property } })}
          />
        ))}
      </>
    )}
  />
)
