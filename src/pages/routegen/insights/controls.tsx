import { t } from '@lingui/core/macro'
import { atom, type PrimitiveAtom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { Ruler } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { type GetFilterSchemaResponse, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  AggregationType,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { PropertyPickerList } from '@/components/event-filters'
import { OptionChip } from '@/components/option-chip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EntryId, EventFilterEntry } from '@/hooks/use-event-filters'
import { cn } from '@/lib/utils'
import { ADDED_UP, aggregations, insightTypes, NUMERIC_AGGREGATIONS, retentionMeasures } from './constants'
import { measuredAs, rowMeasure } from './event-rows'
import { formMeasure, type RetentionOptions } from './retention-options'
import type { RetentionShortcut } from './retention-shortcuts'

const NUMERIC_VALUE_TYPES = new Set([PropertyValueType.INTEGER, PropertyValueType.FLOAT])

const isShortcut = (option: InsightType | RetentionShortcut): option is RetentionShortcut => typeof option === 'string'

/** The kinds of chart. Under Retention are its shortcuts: not kinds, but that one with its form filled in. */
export const InsightTypeChip = ({
  value,
  onChange,
  onShortcut,
}: {
  value: InsightType
  onChange: (insightType: InsightType) => void
  // Not there while the project's events load, which it fills in.
  onShortcut: ((shortcut: RetentionShortcut) => void) | undefined
}) => {
  const shortcuts = [
    { label: t`Lifetime value (LTV)`, value: 'lifetime-value', indented: true },
    { label: t`Return on ad spend (ROAS)`, value: 'return-on-spend', indented: true },
  ] as const
  return (
    <OptionChip<InsightType | RetentionShortcut>
      label={t`insight`}
      options={insightTypes().flatMap(type => (type.value === InsightType.RETENTION ? [type, ...shortcuts] : [type]))}
      value={value}
      onChange={picked => (isShortcut(picked) ? onShortcut?.(picked) : onChange(picked))}
      isOptionDisabled={option => (isShortcut(option) && !onShortcut ? t`Loading events` : null)}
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

const { UNSPECIFIED: FIRST_IN_DATES, FIRST_EVER } = RetentionJoin

const RetentionStartPicker = memo(({ optionsAtom }: { optionsAtom: PrimitiveAtom<RetentionOptions> }) => {
  const [{ join }, setOptions] = useAtom(optionsAtom)
  return (
    <OptionChip
      label={t({ context: 'when somebody is first counted', message: 'start' })}
      options={[
        { label: t`First time in these dates`, value: FIRST_IN_DATES },
        { label: t`First time ever`, value: FIRST_EVER },
      ]}
      value={join === FIRST_EVER ? FIRST_EVER : FIRST_IN_DATES}
      onChange={picked => setOptions(options => ({ ...options, join: picked }))}
    />
  )
})

type RetentionRowProps = {
  entryId: EntryId
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  optionsAtom: PrimitiveAtom<RetentionOptions>
}

const RetentionMeasurePicker = memo(({ entryId, filtersAtom, optionsAtom }: RetentionRowProps) => {
  const measures = retentionMeasures()
  const setEntries = useSetAtom(filtersAtom)
  const setOptions = useSetAtom(optionsAtom)
  const isAlone = useAtomValue(useMemo(() => selectAtom(filtersAtom, ({ length }) => length < 2), [filtersAtom]))
  const hasRanges = useAtomValue(
    useMemo(() => selectAtom(optionsAtom, ({ dayRanges }) => dayRanges.length > 0), [optionsAtom]),
  )
  // Its index: a choice is a new object each time, so any edit of another row would draw this one again.
  const chosenAtom = useMemo(
    () =>
      atom(get => {
        const entries = get(filtersAtom)
        const measure = formMeasure(entries, get(optionsAtom))
        const entry = entries.find(e => e.id === entryId)
        const measured = entry && rowMeasure(InsightType.RETENTION, entry).aggregation
        return retentionMeasures().findIndex(
          ({ aggregation, retentionMeasure }) =>
            retentionMeasure === measure && aggregation === (measured || AggregationType.TOTAL),
        )
      }),
    [filtersAtom, optionsAtom, entryId],
  )
  const choose = (picked: number) => {
    const choice = measures[picked]
    setEntries(entries => measuredAs(entries, choice))
    const onOrAfter = choice.retentionMeasure === RetentionMeasure.CAME_BACK_ON_OR_AFTER
    setOptions(options => ({ ...options, onOrAfter }))
  }
  const blockedReason = (picked: number) => {
    const { retentionMeasure } = measures[picked]
    if (isAlone && ADDED_UP.has(retentionMeasure)) return t`Add a second event first`
    const isOpen = retentionMeasure === RetentionMeasure.CAME_BACK_ON_OR_AFTER
    return isOpen && hasRanges ? t`Doesn't go with day ranges` : null
  }
  return (
    <OptionChip
      label={t`measure`}
      icon={Ruler}
      options={measures.map(({ label }, value) => ({ label, value }))}
      value={useAtomValue(chosenAtom)}
      onChange={choose}
      isOptionDisabled={blockedReason}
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

export const RowAggregationPropertyPicker = memo(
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
  optionsAtom,
  setAggregation,
  setAggregationProperty,
}: {
  insightType: InsightType
  entry: EventFilterEntry
  rowSchema: GetFilterSchemaResponse | null
  rowSchemaError: string | null
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  // Of a retention.
  optionsAtom: PrimitiveAtom<RetentionOptions>
  setAggregation: (id: EntryId, agg: AggregationType) => void
  setAggregationProperty: (id: EntryId, property: string) => void
}) => {
  const { id } = entry
  const isRetention = insightType === InsightType.RETENTION
  // The first event of a retention says when somebody starts, and the last what they did after. One alone says both.
  const isFirst = useAtomValue(useMemo(() => selectAtom(filtersAtom, rows => rows[0]?.id === id), [filtersAtom, id]))
  const isLast = useAtomValue(useMemo(() => selectAtom(filtersAtom, rows => rows.at(-1)?.id === id), [filtersAtom, id]))
  if (isRetention && !isLast) return <RetentionStartPicker optionsAtom={optionsAtom} />
  return (
    <>
      {isRetention && isFirst ? <RetentionStartPicker optionsAtom={optionsAtom} /> : null}
      {isRetention ? (
        <RetentionMeasurePicker entryId={id} filtersAtom={filtersAtom} optionsAtom={optionsAtom} />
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
