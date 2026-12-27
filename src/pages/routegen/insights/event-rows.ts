import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, InsightType, RetentionMeasure } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { lifetimeValueEvents, pickBindings } from '../overview/tile-bindings'
import { eventEntryCap, NUMERIC_AGGREGATIONS, type RetentionChoice } from './constants'

const { TOTAL, PER_USER_AVG, SUM, AVG, MIN, MAX } = AggregationType

const measuresNumber = ({ aggregation }: EventFilterEntry) => NUMERIC_AGGREGATIONS.has(aggregation ?? TOTAL)

const addedRow = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  insightType === InsightType.RETENTION ? entries.find(({ retentionMeasure }) => retentionMeasure) : undefined

/** How the rows of a retention add an event up. `undefined` where they say who came back, and for every other chart. */
export const rowsMeasure = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  addedRow(insightType, entries)?.retentionMeasure

// The nearest measure Retention has for one of Trends that it lacks.
const ADDED_UP: Partial<Record<AggregationType, AggregationType>> = {
  [PER_USER_AVG]: TOTAL,
  [AVG]: SUM,
  [MIN]: SUM,
  [MAX]: SUM,
}

/**
 * What a row asks of its events. Trends takes any measure, and Retention those it adds up. Every other chart counts.
 * The row keeps the measure it has, for the chart it was picked on.
 */
export const rowMeasure = (
  insightType: InsightType,
  { aggregation: picked = TOTAL, aggregationProperty = '', retentionMeasure }: EventFilterEntry,
) => {
  let aggregation: AggregationType = TOTAL
  if (insightType === InsightType.TRENDS) aggregation = picked
  if (insightType === InsightType.RETENTION && retentionMeasure) aggregation = ADDED_UP[picked] ?? picked
  return { aggregation, aggregationProperty: NUMERIC_AGGREGATIONS.has(aggregation) ? aggregationProperty : '' }
}

/**
 * The form's rows for a kind of chart. A retention that adds up has its two, the one it adds up last, even without an
 * event. The same array comes back when nothing changes, so writing it back ends.
 */
export const rowsFor = (insightType: InsightType, entries: EventFilterEntry[]) => {
  const added = addedRow(insightType, entries)
  const rows = added
    ? [entries.find(entry => entry !== added) ?? createEntry(''), added]
    : entries.filter(({ kind, filters }) => kind || filters.length > 0).slice(0, eventEntryCap(insightType))
  return rows.length === entries.length && rows.every((row, i) => row === entries[i]) ? entries : rows
}

/** The two rows of a retention, its second one measured another way. */
export const measuredAs = ([first, second]: EventFilterEntry[], { aggregation, retentionMeasure }: RetentionChoice) => {
  const aggregationProperty = aggregation === SUM ? second.aggregationProperty : ''
  return rowsFor(InsightType.RETENTION, [first, { ...second, aggregation, aggregationProperty, retentionMeasure }])
}

/** The two rows of a saved retention that adds up. */
export const totalsEntries = (
  retentionMeasure: RetentionMeasure,
  [first = createEntry(''), second = createEntry('')]: EventFilterEntry[],
) => [first, { ...second, retentionMeasure }]

/**
 * The rows of a lifetime value, from the events a project sends. What the form has in its place stays: a row that
 * measures a number, an event's filters, and the first event of a retention, or both where no payment has a known name.
 */
export const lifetimeValueRows = (insightType: InsightType, entries: EventFilterEntry[], events: EventNameMeta[]) => {
  const [start, payment] = lifetimeValueEvents(pickBindings(events))
  const isRetention = insightType === InsightType.RETENTION
  const [first, second] = isRetention ? entries : []
  const added = isRetention ? second : (entries.slice(1).find(measuresNumber) ?? entries.find(measuresNumber))
  const keepsAdded = added?.kind && ((measuresNumber(added) && added.aggregationProperty) || !payment.kind)
  const filtersOf = (event: string) => entries.findLast(({ kind }) => event && kind === event)?.filters
  return [
    first?.kind ? first : createEntry(start.kind, { filters: filtersOf(start.kind) }),
    {
      ...(keepsAdded ? added : createEntry(payment.kind, { ...payment, filters: filtersOf(payment.kind) })),
      aggregation: SUM,
      retentionMeasure: RetentionMeasure.PER_PERSON,
    },
  ]
}
