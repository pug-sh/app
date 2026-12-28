import { selectOrdinal, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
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
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { PropertyPickerList } from '@/components/event-filters'
import { OptionChip } from '@/components/option-chip'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EntryId, EventFilterEntry } from '@/hooks/use-event-filters'
import { isComposing } from '@/lib/composing'
import { PERCENTILE_RANGE } from '@/lib/query-limits'
import { cn } from '@/lib/utils'
import { parseGoal, typedGoal } from './analysis'
import {
  ADDED_UP,
  howOftenMeasures,
  isPercentile,
  MEDIAN,
  PROPERTY_AGGREGATIONS,
  retentionMeasures,
  trendMeasures,
} from './constants'
import { measuredAs, rowMeasure } from './event-rows'
import { formMeasure, type RetentionOptions } from './retention-options'
import { sessionMeasures } from './sessions'
import { measureBlockedReason } from './weekday-hour-view'

const NUMERIC_VALUE_TYPES = new Set([PropertyValueType.INTEGER, PropertyValueType.FLOAT])

type SetAggregation = (id: EntryId, aggregation: AggregationType, percentile?: number) => void

// Whether a row's property may be a text: different values are counted of any, and every other measure needs numbers.
const mayHoldText = ({ aggregation, aggregationProperty }: EventFilterEntry, schema: GetFilterSchemaResponse | null) =>
  aggregation === AggregationType.DISTINCT && !holdsNumbers(schema, aggregationProperty)

const RowAggregationPicker = memo(
  ({
    entry,
    schema,
    byWeekdayHour,
    setAggregation,
    setAggregationProperty,
  }: {
    entry: EventFilterEntry
    schema: GetFilterSchemaResponse | null
    // Whether the trend is drawn by the hours of a week, which only counts can be.
    byWeekdayHour: boolean
    setAggregation: SetAggregation
    setAggregationProperty: (id: EntryId, property: string) => void
  }) => {
    const { id, aggregation, percentile } = entry
    const measures = trendMeasures()
    // A median is a percentile with an entry of its own.
    const chosen = measures.findIndex(
      measure =>
        measure.aggregation === (aggregation || AggregationType.TOTAL) &&
        (measure.percentile === MEDIAN) === (percentile === MEDIAN),
    )
    const choose = (picked: number) => {
      // The same one again would put a percentile back to where it started.
      if (picked === chosen) return
      const { reads, ...next } = measures[picked]
      setAggregation(id, next.aggregation, next.percentile)
      if (reads === 'numbers' && mayHoldText(entry, schema)) setAggregationProperty(id, '')
    }
    return (
      <OptionChip
        label={t`measure`}
        icon={Ruler}
        options={measures.map(({ label, group, hint }, value) => ({ label, group, hint, value }))}
        value={chosen}
        onChange={choose}
        isOptionDisabled={picked => (byWeekdayHour ? measureBlockedReason(measures[picked].aggregation) : null)}
      />
    )
  },
)

const HowOftenMeasurePicker = memo(
  ({
    entry,
    schema,
    setAggregation,
    setAggregationProperty,
  }: {
    entry: EventFilterEntry
    schema: GetFilterSchemaResponse | null
    setAggregation: SetAggregation
    setAggregationProperty: (id: EntryId, property: string) => void
  }) => {
    const { id, aggregationProperty } = entry
    const measured = rowMeasure(InsightType.HOW_OFTEN, entry).aggregation
    const choose = (picked: AggregationType) => {
      // The same one again would put a trend's own measure of the property aside.
      if (picked === measured) return
      setAggregation(id, picked)
      if (picked === AggregationType.SUM && !holdsNumbers(schema, aggregationProperty)) setAggregationProperty(id, '')
    }
    return (
      <OptionChip label={t`measure`} icon={Ruler} options={howOftenMeasures()} value={measured} onChange={choose} />
    )
  },
)

const PERCENTILES = [75, 90, 95, 99]

const percentileName = (percentile: number) =>
  selectOrdinal(percentile, { one: '#st', two: '#nd', few: '#rd', other: '#th' })

const PercentileField = ({ onPick, close }: { onPick: (percentile: number) => void; close: () => void }) => {
  const [draft, setDraft] = useState('')
  const typed = parseGoal(draft, undefined)
  const least = typedGoal(PERCENTILE_RANGE.min, undefined)
  const most = typedGoal(PERCENTILE_RANGE.max, undefined)
  const pick = () => {
    if (!isPercentile(typed)) return
    setDraft('')
    onPick(typed)
  }
  return (
    <label className="flex items-center gap-2 px-3 py-1 text-xs text-muted-foreground">
      <Trans>
        Other, {least} to {most}
      </Trans>
      <Input
        inputMode="decimal"
        aria-invalid={draft.trim() !== '' && !isPercentile(typed)}
        className="h-7 w-14 shrink-0 px-2 text-xs tabular-nums md:text-xs"
        value={draft}
        onChange={event => setDraft(event.target.value)}
        // A phone's number pad may have no Enter, so leaving takes the number too, but not for another one of the list.
        onBlur={({ currentTarget, relatedTarget }) => {
          if (!currentTarget.closest('[data-slot=popover-content]')?.contains(relatedTarget)) pick()
        }}
        onKeyDown={event => {
          if (isComposing(event)) return
          if (event.key === 'Enter' && isPercentile(typed)) {
            pick()
            close()
          }
          // It closes the list, and the field is left with it.
          if (event.key === 'Escape') setDraft('')
        }}
      />
    </label>
  )
}

const RowPercentilePicker = memo(
  ({
    entryId,
    percentile,
    setAggregation,
  }: {
    entryId: EntryId
    percentile: number
    setAggregation: SetAggregation
  }) => {
    const pick = (picked: number) => setAggregation(entryId, AggregationType.PERCENTILE, picked)
    const offered = [...new Set([...PERCENTILES, percentile])].sort((a, b) => a - b)
    return (
      <OptionChip
        label={t`percentile`}
        options={offered.map(value => ({ label: percentileName(value), value }))}
        value={percentile}
        onChange={pick}
        footer={close => <PercentileField onPick={pick} close={close} />}
      />
    )
  },
)

const SessionMeasurePicker = memo(
  ({ entryId, filtersAtom }: { entryId: EntryId; filtersAtom: PrimitiveAtom<EventFilterEntry[]> }) => {
    const setEntries = useSetAtom(filtersAtom)
    const measureAtom = useMemo(
      () => selectAtom(filtersAtom, entries => entries.find(e => e.id === entryId)?.sessionMetric),
      [filtersAtom, entryId],
    )
    return (
      <OptionChip
        label={t`measure`}
        icon={Ruler}
        options={sessionMeasures()}
        value={useAtomValue(measureAtom) ?? SessionMetric.SESSIONS}
        onChange={sessionMetric =>
          setEntries(entries => entries.map(e => (e.id === entryId ? { ...e, sessionMetric } : e)))
        }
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
  schema: GetFilterSchemaResponse | null
}

const RetentionMeasurePicker = memo(({ entryId, filtersAtom, optionsAtom, schema }: RetentionRowProps) => {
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
    const readable = (entry: EventFilterEntry) =>
      entry.id === entryId && mayHoldText(entry, schema) ? { ...entry, aggregationProperty: '' } : entry
    setEntries(entries => measuredAs(entries.map(readable), choice))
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

const holdsNumbers = (schema: GetFilterSchemaResponse | null, property: string | undefined) => {
  const numeric = filterNumericSchema(schema)
  const keys = numeric ? [...numeric.autoPropertyKeys, ...numeric.customPropertyKeys] : []
  return keys.some(({ name }) => name === property)
}

export const RowAggregationPropertyPicker = memo(
  ({
    label,
    entryId,
    filtersAtom,
    schema,
    schemaError,
    takesText = false,
    setAggregationProperty,
  }: {
    label: string
    entryId: EntryId
    filtersAtom: PrimitiveAtom<EventFilterEntry[]>
    schema: GetFilterSchemaResponse | null
    schemaError: string | null
    // Whether its measure can do without numbers.
    takesText?: boolean
    setAggregationProperty: (id: EntryId, property: string) => void
  }) => {
    const [open, setOpen] = useState(false)
    const propertyAtom = useMemo(
      () => selectAtom(filtersAtom, entries => entries.find(e => e.id === entryId)?.aggregationProperty ?? ''),
      [filtersAtom, entryId],
    )
    const value = useAtomValue(propertyAtom)
    const offered = useMemo(() => (takesText ? schema : filterNumericSchema(schema)), [takesText, schema])

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7 hover:bg-muted/40 transition-colors">
          <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs">{label}</span>
          <span
            translate={value ? 'no' : undefined}
            className={cn('px-2 h-full flex items-center', !value && 'text-muted-foreground')}
          >
            {value || (takesText ? t`Select property` : t`Select numeric property`)}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <PropertyPickerList
            schema={offered}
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
  setAggregation: SetAggregation
  setAggregationProperty: (id: EntryId, property: string) => void
}) => {
  const { id } = entry
  const { aggregation, percentile } = rowMeasure(insightType, entry)
  const isRetention = insightType === InsightType.RETENTION
  const isHowOften = insightType === InsightType.HOW_OFTEN
  // The first event of a retention says when somebody starts, and the last what they did after. One alone says both.
  const isFirst = useAtomValue(useMemo(() => selectAtom(filtersAtom, rows => rows[0]?.id === id), [filtersAtom, id]))
  const isLast = useAtomValue(useMemo(() => selectAtom(filtersAtom, rows => rows.at(-1)?.id === id), [filtersAtom, id]))
  if (insightType === InsightType.SESSION_STATS) return <SessionMeasurePicker entryId={id} filtersAtom={filtersAtom} />
  if (isRetention && !isLast) return <RetentionStartPicker optionsAtom={optionsAtom} />
  const measurePicker = () => {
    if (isRetention) {
      return (
        <RetentionMeasurePicker entryId={id} filtersAtom={filtersAtom} optionsAtom={optionsAtom} schema={rowSchema} />
      )
    }
    const row = { entry, schema: rowSchema, setAggregation, setAggregationProperty }
    if (isHowOften) return <HowOftenMeasurePicker {...row} />
    return <RowAggregationPicker {...row} byWeekdayHour={insightType === InsightType.WEEKDAY_HOUR} />
  }
  return (
    <>
      {isRetention && isFirst ? <RetentionStartPicker optionsAtom={optionsAtom} /> : null}
      {measurePicker()}
      {percentile !== undefined && percentile !== MEDIAN ? (
        <RowPercentilePicker entryId={id} percentile={percentile} setAggregation={setAggregation} />
      ) : null}
      {PROPERTY_AGGREGATIONS.has(aggregation) && (
        <RowAggregationPropertyPicker
          label={isRetention || isHowOften ? t`sum of` : t`property`}
          entryId={id}
          filtersAtom={filtersAtom}
          schema={rowSchema}
          schemaError={rowSchemaError}
          takesText={aggregation === AggregationType.DISTINCT}
          setAggregationProperty={setAggregationProperty}
        />
      )}
    </>
  )
}
