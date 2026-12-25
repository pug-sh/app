import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { PrimitiveAtom } from 'jotai'
import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { Ruler } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { type GetFilterSchemaResponse, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { PropertyPickerList } from '@/components/event-filters'
import { OptionChip } from '@/components/option-chip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EntryId, EventFilterEntry } from '@/hooks/use-event-filters'
import { cn } from '@/lib/utils'
import { aggregations, NUMERIC_AGGREGATIONS } from './constants'

const NUMERIC_VALUE_TYPES = new Set([PropertyValueType.INTEGER, PropertyValueType.FLOAT])

const RowAggregationPicker = memo(
  ({
    entryId,
    filtersAtom,
    setAggregation,
  }: {
    entryId: EntryId
    filtersAtom: PrimitiveAtom<EventFilterEntry[]>
    setAggregation: (id: EntryId, agg: AggregationType) => void
  }) => {
    const aggregationAtom = useMemo(
      () =>
        selectAtom(filtersAtom, entries => entries.find(e => e.id === entryId)?.aggregation || AggregationType.TOTAL),
      [filtersAtom, entryId],
    )
    const value = useAtomValue(aggregationAtom)
    return (
      <OptionChip
        label={t`measure`}
        icon={Ruler}
        options={aggregations()}
        value={value}
        onChange={v => setAggregation(entryId, v)}
      />
    )
  },
)

export const filterNumericSchema = (schema: GetFilterSchemaResponse | null): GetFilterSchemaResponse | null => {
  if (!schema) return null
  return {
    ...schema,
    autoPropertyKeys: schema.autoPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
    customPropertyKeys: schema.customPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
    profilePropertyKeys: schema.profilePropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
  }
}

const RowAggregationPropertyPicker = memo(
  ({
    entryId,
    filtersAtom,
    schema,
    schemaError,
    setAggregationProperty,
  }: {
    entryId: EntryId
    filtersAtom: PrimitiveAtom<EventFilterEntry[]>
    schema: GetFilterSchemaResponse | null
    schemaError: string | null
    setAggregationProperty: (id: EntryId, property: string) => void
  }) => {
    const [open, setOpen] = useState(false)
    const propertyAtom = useMemo(
      () => selectAtom(filtersAtom, entries => entries.find(e => e.id === entryId)?.aggregationProperty ?? ''),
      [filtersAtom, entryId],
    )
    const value = useAtomValue(propertyAtom)
    const numericSchema = useMemo(() => filterNumericSchema(schema), [schema])

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7 hover:bg-muted/40 transition-colors">
          <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">
            <Trans>property</Trans>
          </span>
          <span
            translate={value ? 'no' : undefined}
            className={cn('px-2 h-full flex items-center', !value && 'text-muted-foreground')}
          >
            {value || t`Select numeric property`}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <PropertyPickerList
            schema={numericSchema}
            schemaError={schemaError}
            placeholder={t`Aggregate property...`}
            mode={{ kind: 'pick' }}
            onSelect={name => {
              setAggregationProperty(entryId, name)
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
    )
  },
)

export const InsightsRowAggregationControls = ({
  entry,
  rowSchema,
  rowSchemaError,
  filtersAtom,
  setAggregation,
  setAggregationProperty,
}: {
  entry: EventFilterEntry
  rowSchema: GetFilterSchemaResponse | null
  rowSchemaError: string | null
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  setAggregation: (id: EntryId, agg: AggregationType) => void
  setAggregationProperty: (id: EntryId, property: string) => void
}) => (
  <>
    <RowAggregationPicker entryId={entry.id} filtersAtom={filtersAtom} setAggregation={setAggregation} />
    {NUMERIC_AGGREGATIONS.has(entry.aggregation ?? AggregationType.TOTAL) && (
      <RowAggregationPropertyPicker
        entryId={entry.id}
        filtersAtom={filtersAtom}
        schema={rowSchema}
        schemaError={rowSchemaError}
        setAggregationProperty={setAggregationProperty}
      />
    )}
  </>
)
