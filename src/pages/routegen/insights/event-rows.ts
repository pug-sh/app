import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, CohortMetricsBasis, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { lifetimeValueEvents, pickBindings } from '../overview/tile-bindings'
import { eventEntryCap, NUMERIC_AGGREGATIONS } from './constants'

const { TOTAL, PER_USER_AVG, SUM, AVG, MIN, MAX } = AggregationType

const measuresNumber = ({ aggregation }: EventFilterEntry) => NUMERIC_AGGREGATIONS.has(aggregation ?? TOTAL)

// It only says when a person starts.
const asFirst = (row = createEntry('')): EventFilterEntry => {
  if ((row.aggregation || TOTAL) === TOTAL && !row.aggregationProperty && !row.inTotal) return row
  return { ...row, aggregation: TOTAL, aggregationProperty: '', inTotal: false }
}

// What a measure of another chart comes to per person. The rest are this chart's own.
const PER_PERSON: Partial<Record<AggregationType, AggregationType>> = {
  [PER_USER_AVG]: TOTAL,
  [AVG]: SUM,
  [MIN]: SUM,
  [MAX]: SUM,
}

const asSecond = (row = createEntry('')): EventFilterEntry => {
  const aggregation = PER_PERSON[row.aggregation ?? TOTAL]
  return aggregation === undefined ? row : { ...row, aggregation }
}

// A row that adds up a number is what follows, whichever place another chart gave it.
const cohortMetricsRows = (entries: EventFilterEntry[]) => {
  const later = entries.findIndex((entry, i) => i > 0 && measuresNumber(entry))
  let secondAt = later
  if (later === -1) secondAt = entries[0] && measuresNumber(entries[0]) ? 0 : 1
  const rows = [asFirst(entries.find((_, i) => i !== secondAt)), asSecond(entries[secondAt])]
  return entries.length === 2 && rows.every((row, i) => row === entries[i]) ? entries : rows
}

/**
 * What a row asks of its events. Trends takes any measure, and cohort metrics their own. Every other chart counts,
 * whatever the row held before.
 */
export const rowMeasure = (
  insightType: InsightType,
  { aggregation = TOTAL, aggregationProperty = '' }: EventFilterEntry,
) => {
  if (insightType !== InsightType.TRENDS && insightType !== InsightType.COHORT_METRICS) {
    return { aggregation: TOTAL, aggregationProperty: '' }
  }
  return { aggregation, aggregationProperty: NUMERIC_AGGREGATIONS.has(aggregation) ? aggregationProperty : '' }
}

/**
 * The form's rows for a kind of chart. Cohort metrics always have their two, whose event may still be missing. Every
 * other kind loses the rows without one, and those it doesn't take. Rows that fit come back as the same array, so
 * writing them back ends.
 */
export const rowsFor = (insightType: InsightType, entries: EventFilterEntry[]) => {
  if (insightType === InsightType.COHORT_METRICS) return cohortMetricsRows(entries)
  const rows = entries.filter(({ kind, filters }) => kind || filters.length > 0).slice(0, eventEntryCap(insightType))
  return rows.length === entries.length ? entries : rows
}

/**
 * Whether a chart's numbers are in total, which the server keeps with the chart. Left out where they are per person, and
 * of every other chart, which it would refuse.
 */
export const basisOf = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  insightType === InsightType.COHORT_METRICS && entries.some(({ inTotal }) => inTotal)
    ? CohortMetricsBasis.TOTAL
    : undefined

/**
 * The rows of a lifetime value, from the events a project sends. What a form already has in its place stays: a row that
 * adds up a number, and the first event of cohort metrics.
 */
export const lifetimeValueRows = (
  insightType: InsightType,
  entries: EventFilterEntry[],
  events: readonly EventNameMeta[],
) => {
  const [first, second] = cohortMetricsRows(entries)
  const [start, payment] = lifetimeValueEvents(pickBindings([...events]))
  const keepsFirst = insightType === InsightType.COHORT_METRICS && first.kind
  // One without its property is no better than the project's payments, where those are known.
  const keepsSecond = second.kind && measuresNumber(second) && (second.aggregationProperty || !payment.kind)
  return [
    keepsFirst ? first : createEntry(start.kind),
    keepsSecond ? { ...second, inTotal: false } : createEntry(payment.kind, payment),
  ]
}
