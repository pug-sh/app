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

// What a measure of trends comes to when it is added up. The rest are Retention's own.
const ADDED_UP: Partial<Record<AggregationType, AggregationType>> = {
  [PER_USER_AVG]: TOTAL,
  [AVG]: SUM,
  [MIN]: SUM,
  [MAX]: SUM,
}

// The one that is added up follows the other, whichever place another chart gave it.
const totalsRows = (entries: EventFilterEntry[], added: EventFilterEntry) => {
  const aggregation = ADDED_UP[added.aggregation ?? TOTAL]
  const first = entries.find(entry => entry !== added) ?? createEntry('')
  return [first, aggregation === undefined ? added : { ...added, aggregation }]
}

/**
 * What a row asks of its events. Trends takes any measure, and Retention those it adds up. Every other chart counts,
 * whatever the row held before.
 */
export const rowMeasure = (
  insightType: InsightType,
  { aggregation = TOTAL, aggregationProperty = '', retentionMeasure }: EventFilterEntry,
) => {
  if (insightType !== InsightType.TRENDS && !(insightType === InsightType.RETENTION && retentionMeasure)) {
    return { aggregation: TOTAL, aggregationProperty: '' }
  }
  return { aggregation, aggregationProperty: NUMERIC_AGGREGATIONS.has(aggregation) ? aggregationProperty : '' }
}

/**
 * The form's rows for a kind of chart. A retention that adds up always has its two, whose event may still be missing.
 * Every other chart loses the rows without one, and those it doesn't take. Rows that fit come back as the same array, so
 * writing them back ends.
 */
export const rowsFor = (insightType: InsightType, entries: EventFilterEntry[]) => {
  const added = addedRow(insightType, entries)
  const rows = added
    ? totalsRows(entries, added)
    : entries.filter(({ kind, filters }) => kind || filters.length > 0).slice(0, eventEntryCap(insightType))
  return rows.length === entries.length && rows.every((row, i) => row === entries[i]) ? entries : rows
}

/** The two rows of a retention, its second one measured another way. */
export const measuredAs = ([first, second]: EventFilterEntry[], { aggregation, retentionMeasure }: RetentionChoice) => {
  const aggregationProperty = aggregation === SUM ? second.aggregationProperty : ''
  return rowsFor(InsightType.RETENTION, [first, { ...second, aggregation, aggregationProperty, retentionMeasure }])
}

/** The rows of a retention that adds up, from its events. A draft can lack one: a lone count is the first. */
export const totalsEntries = (retentionMeasure: RetentionMeasure, entries: EventFilterEntry[]) => {
  const isSecond = entries.length === 1 && (entries[0].aggregation || TOTAL) !== TOTAL
  const [first, second] = isSecond ? [undefined, entries[0]] : entries
  return [first ?? createEntry(''), { ...(second ?? createEntry('')), retentionMeasure }]
}

/**
 * The rows of a lifetime value, from the events a project sends. What a form already has in its place stays: a row that
 * adds up a number, and the first event of a retention. Its second one does too where no payment has a known name.
 */
export const lifetimeValueRows = (
  insightType: InsightType,
  entries: EventFilterEntry[],
  events: readonly EventNameMeta[],
) => {
  const [start, payment] = lifetimeValueEvents(pickBindings([...events]))
  const [first, second] = insightType === InsightType.RETENTION ? entries : []
  const added = second ?? entries.slice(1).find(measuresNumber) ?? entries.find(measuresNumber)
  const keepsAdded = added?.kind && ((measuresNumber(added) && added.aggregationProperty) || !payment.kind)
  return [
    first?.kind ? first : createEntry(start.kind),
    {
      ...(keepsAdded ? added : createEntry(payment.kind, payment)),
      aggregation: SUM,
      retentionMeasure: RetentionMeasure.PER_PERSON,
    },
  ]
}
