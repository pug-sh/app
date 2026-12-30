import { atom, type PrimitiveAtom, useAtom } from 'jotai'
import { useCallback, useMemo, useState } from 'react'
import {
  AggregationType,
  type RetentionMeasure,
  type SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { PROPERTY_AGGREGATIONS, percentileOf } from '@/pages/routegen/insights/constants'

declare const entryIdBrand: unique symbol
export type EntryId = string & { [entryIdBrand]: true }

export type EventFilterEntry = {
  readonly id: EntryId
  readonly kind: string
  readonly filters: readonly ActiveFilter[]
  readonly aggregation?: AggregationType
  readonly aggregationProperty?: string
  // Which one, while the measure is a percentile.
  readonly percentile?: number
  // Off the chart, and only while the chart has a formula.
  readonly hidden?: boolean
  // How Retention adds this event up. Without it, Retention says who came back to it.
  readonly retentionMeasure?: RetentionMeasure
  // What a chart of sessions says of those with this event. Without it, how many there were.
  readonly sessionMetric?: SessionMetric
  // Any event with a line for each kind, as a trend saved without `combineKinds` has it. Without it, one line.
  readonly perKind?: boolean
}

export const newEntryId = () =>
  (crypto.randomUUID?.() ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`) as EntryId

export const createEntry = (
  kind: string,
  opts?: {
    filters?: readonly ActiveFilter[]
    aggregation?: AggregationType
    aggregationProperty?: string
    percentile?: number
    hidden?: boolean
    retentionMeasure?: RetentionMeasure
    sessionMetric?: SessionMetric
    perKind?: boolean
  },
): EventFilterEntry => {
  const percentile = percentileOf(opts?.aggregation, opts?.percentile)
  return {
    id: newEntryId(),
    kind,
    filters: opts?.filters ?? [],
    ...(opts?.aggregation !== undefined && { aggregation: opts.aggregation }),
    ...(opts?.aggregationProperty !== undefined && { aggregationProperty: opts.aggregationProperty }),
    ...(percentile !== undefined && { percentile }),
    ...(opts?.hidden && { hidden: true }),
    ...(opts?.retentionMeasure && { retentionMeasure: opts.retentionMeasure }),
    ...(opts?.sessionMetric && { sessionMetric: opts.sessionMetric }),
    ...(opts?.perKind && { perKind: true }),
  }
}

export const serializeEntry = (e: EventFilterEntry) => ({
  kind: e.kind,
  filters: e.filters,
  ...(e.aggregation !== undefined && { aggregation: e.aggregation }),
  ...(e.aggregationProperty !== undefined && { aggregationProperty: e.aggregationProperty }),
  ...(e.percentile !== undefined && { percentile: e.percentile }),
  ...(e.hidden && { hidden: true }),
  ...(e.retentionMeasure && { retentionMeasure: e.retentionMeasure }),
  ...(e.sessionMetric && { sessionMetric: e.sessionMetric }),
  ...(e.perKind && { perKind: true }),
})

export type EventFiltersController = {
  readonly entries: EventFilterEntry[]
  readonly validEntries: EventFilterEntry[]
  readonly filtersAtom: PrimitiveAtom<EventFilterEntry[]>
  readonly setAggregation: (id: EntryId, aggregation: AggregationType, percentile?: number) => void
  readonly setAggregationProperty: (id: EntryId, aggregationProperty: string) => void
  readonly setHidden: (id: EntryId, hidden: boolean) => void
  readonly reset: (nextEntries?: EventFilterEntry[]) => void
}

export const useEventFilters = (defaultEntries: EventFilterEntry[] = []): EventFiltersController => {
  const [filtersAtom] = useState(() => atom<EventFilterEntry[]>(defaultEntries))
  const [entries, setEntries] = useAtom(filtersAtom)

  const validEntries = useMemo(() => entries.filter(e => e.kind), [entries])

  const setAggregation = useCallback(
    (id: EntryId, aggregation: AggregationType, percentile?: number) => {
      setEntries(prev =>
        prev.map(e => {
          if (e.id !== id) return e
          const measured = { ...e, aggregation, percentile: percentileOf(aggregation, percentile) }
          return PROPERTY_AGGREGATIONS.has(aggregation) ? measured : { ...measured, aggregationProperty: '' }
        }),
      )
    },
    [setEntries],
  )

  const setAggregationProperty = useCallback(
    (id: EntryId, aggregationProperty: string) => {
      setEntries(prev => prev.map(e => (e.id === id ? { ...e, aggregationProperty } : e)))
    },
    [setEntries],
  )

  const setHidden = useCallback(
    (id: EntryId, hidden: boolean) => {
      setEntries(prev => prev.map(e => (e.id === id ? { ...e, hidden } : e)))
    },
    [setEntries],
  )

  const reset = useCallback(
    (nextEntries: EventFilterEntry[] = []) => {
      setEntries(nextEntries)
    },
    [setEntries],
  )

  return { entries, validEntries, filtersAtom, setAggregation, setAggregationProperty, setHidden, reset } as const
}
