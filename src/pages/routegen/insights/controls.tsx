import { t } from '@lingui/core/macro'
import type { PrimitiveAtom } from 'jotai'
import { useAtomValue, useSetAtom } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { Ruler } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { type GetFilterSchemaResponse, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { PropertyPickerList } from '@/components/event-filters'
import { OptionChip } from '@/components/option-chip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EntryId, EventFilterEntry } from '@/hooks/use-event-filters'
import { cn } from '@/lib/utils'
import { aggregations, insightTypes, NUMERIC_AGGREGATIONS, retentionMeasures } from './constants'
import { measuredAs, rowMeasure } from './event-rows'

const NUMERIC_VALUE_TYPES = new Set([PropertyValueType.INTEGER, PropertyValueType.FLOAT])

const LIFETIME_VALUE = 'lifetime-value'

/** The kinds of chart, with a lifetime value under Retention: not a kind, but that one with its events filled in. */
export const InsightTypeChip = ({
  value,
  onChange,
  onLifetimeValue,
}: {
  value: InsightType
  onChange: (insightType: InsightType) => void
  // Not there while the project's events load, which it fills in.
  onLifetimeValue: (() => void) | undefined
}) => {
  const lifetimeValue = { label: t`Lifetime value (LTV)`, value: LIFETIME_VALUE, indented: true } as const
  return (
    <OptionChip<InsightType | typeof LIFETIME_VALUE>
      label={t`insight`}
      options={insightTypes().flatMap(type => (type.value === InsightType.RETENTION ? [type, lifetimeValue] : [type]))}
      value={value}
      onChange={picked => (picked === LIFETIME_VALUE ? onLifetimeValue?.() : onChange(picked))}
      isOptionDisabled={option => (option === LIFETIME_VALUE && !onLifetimeValue ? t`Loading events` : null)}
    />
  )
}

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

type RetentionMeasureProps = { entryId: EntryId; filtersAtom: PrimitiveAtom<EventFilterEntry[]> }

const RetentionMeasurePicker = memo(({ entryId, filtersAtom }: RetentionMeasureProps) => {
  const measures = retentionMeasures()
  const setEntries = useSetAtom(filtersAtom)
  // Its index: a choice is a new object each time, so any edit of another row would draw this one again.
  const chosenAtom = useMemo(
    () =>
      selectAtom(filtersAtom, entries => {
        const entry = entries.find(e => e.id === entryId)
        const measured = entry && rowMeasure(InsightType.RETENTION, entry).aggregation
        return retentionMeasures().findIndex(
          ({ aggregation, retentionMeasure }) =>
            retentionMeasure === entry?.retentionMeasure && aggregation === (measured || AggregationType.TOTAL),
        )
      }),
    [filtersAtom, entryId],
  )
  return (
    <OptionChip
      label={t`measure`}
      icon={Ruler}
      options={measures.map(({ label }, value) => ({ label, value }))}
      value={useAtomValue(chosenAtom)}
      onChange={picked => setEntries(entries => measuredAs(entries, measures[picked]))}
    />
  )
})

export const filterNumericSchema = (schema: GetFilterSchemaResponse | null): GetFilterSchemaResponse | null => {
  if (!schema) return null
  return {
    ...schema,
    autoPropertyKeys: schema.autoPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
    customPropertyKeys: schema.customPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
  }
}

const RowAggregationPropertyPicker = memo(
  ({
    label,
    entryId,
    filtersAtom,
    schema,
    schemaError,
    setAggregationProperty,
  }: {
    label: string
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
          <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">{label}</span>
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
  insightType,
  entry,
  rowSchema,
  rowSchemaError,
  filtersAtom,
  setAggregation,
  setAggregationProperty,
}: {
  insightType: InsightType
  entry: EventFilterEntry
  rowSchema: GetFilterSchemaResponse | null
  rowSchemaError: string | null
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  setAggregation: (id: EntryId, agg: AggregationType) => void
  setAggregationProperty: (id: EntryId, property: string) => void
}) => {
  const { id } = entry
  const isRetention = insightType === InsightType.RETENTION
  const comesFirst = useAtomValue(
    useMemo(() => selectAtom(filtersAtom, ([first]) => first?.id === id), [filtersAtom, id]),
  )
  // The first event of a retention only says when somebody starts.
  if (isRetention && comesFirst) return null
  return (
    <>
      {isRetention ? (
        <RetentionMeasurePicker entryId={id} filtersAtom={filtersAtom} />
      ) : (
        <RowAggregationPicker entryId={id} filtersAtom={filtersAtom} setAggregation={setAggregation} />
      )}
      {NUMERIC_AGGREGATIONS.has(rowMeasure(insightType, entry).aggregation) && (
        <RowAggregationPropertyPicker
          label={isRetention ? t`sum of` : t`property`}
          entryId={id}
          filtersAtom={filtersAtom}
          schema={rowSchema}
          schemaError={rowSchemaError}
          setAggregationProperty={setAggregationProperty}
        />
      )}
    </>
  )
}
