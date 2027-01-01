import { AggregationType, InsightType, RetentionMeasure } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { ADDED_UP, eventEntryCap, PROPERTY_AGGREGATIONS, percentileOf, type RetentionChoice } from './constants'

const { UNSPECIFIED, TOTAL, UNIQUE_USERS, PER_USER_AVG, SUM, AVG, MIN, MAX } = AggregationType
const { PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
const { RETURN_ON_SPEND, PER_CONVERTED_PERSON } = RetentionMeasure

/** Whether an event is there to ask about: by its name, or by its filters alone, as an assistant can save one. */
export const isChosen = (event: { kind: string; filters: readonly unknown[] } | null | undefined) =>
  !!event && (event.kind !== '' || event.filters.length > 0)

const TAKES_ANY_EVENT = new Set([InsightType.TRENDS, InsightType.WEEKDAY_HOUR, InsightType.NEW_AND_LOST])

export const takesAnyEvent = (insightType: InsightType | undefined) =>
  insightType !== undefined && TAKES_ANY_EVENT.has(insightType)

const TAKES_SAVED = new Set([
  InsightType.TRENDS,
  InsightType.WEEKDAY_HOUR,
  InsightType.SEGMENTATION,
  InsightType.FUNNEL,
])

/** Whether a chart's rows can be saved events. The server refuses one everywhere else. */
export const takesSavedEvents = (insightType: InsightType | undefined) =>
  insightType !== undefined && TAKES_SAVED.has(insightType)

const addedRow = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  insightType === InsightType.RETENTION ? entries.find(({ retentionMeasure }) => retentionMeasure) : undefined

/** How the rows of a retention add an event up. `undefined` where they say who came back, and for every other chart. */
export const rowsMeasure = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  addedRow(insightType, entries)?.retentionMeasure

// Trends' measures as Retention and How often have them, or the nearest that they have.
const NEAREST: Record<AggregationType, AggregationType> = {
  [UNSPECIFIED]: TOTAL,
  [TOTAL]: TOTAL,
  [UNIQUE_USERS]: UNIQUE_USERS,
  [PER_USER_AVG]: TOTAL,
  [SUM]: SUM,
  [AVG]: SUM,
  [MIN]: SUM,
  [MAX]: SUM,
  [PERCENTILE]: SUM,
  [TRIMMED_AVG]: SUM,
  [MODE]: SUM,
  [DISTINCT]: TOTAL,
  [STDDEV]: SUM,
}

const addedUp = (picked: AggregationType, retentionMeasure: RetentionMeasure) => {
  if (retentionMeasure === RETURN_ON_SPEND) return SUM
  // Of those who did it, everybody did.
  if (retentionMeasure === PER_CONVERTED_PERSON && picked === UNIQUE_USERS) return TOTAL
  return NEAREST[picked]
}

/**
 * What a row asks of its events. Trends takes any measure, Retention those it adds up, and How often one for each
 * person. Every other chart counts. The row keeps the measure it has, for the chart it was picked on. Any event is one
 * line on a trend, unless it was saved with one for each kind. The other charts take all kinds together by themselves.
 */
export const rowMeasure = (
  insightType: InsightType,
  {
    kind,
    aggregation: picked = TOTAL,
    aggregationProperty = '',
    percentile,
    retentionMeasure,
    perKind,
  }: EventFilterEntry,
) => {
  let aggregation: AggregationType = TOTAL
  if (insightType === InsightType.TRENDS || insightType === InsightType.WEEKDAY_HOUR) aggregation = picked
  if (insightType === InsightType.HOW_OFTEN && NEAREST[picked] === SUM) aggregation = SUM
  if (insightType === InsightType.RETENTION && retentionMeasure) aggregation = addedUp(picked, retentionMeasure)
  return {
    aggregation,
    aggregationProperty: PROPERTY_AGGREGATIONS.has(aggregation) ? aggregationProperty : '',
    percentile: percentileOf(aggregation, percentile),
    ...(insightType === InsightType.TRENDS && !kind && !perKind && { combineKinds: true }),
  }
}

const fittedRows = (insightType: InsightType, entries: EventFilterEntry[]) => {
  const added = addedRow(insightType, entries)
  if (added) return [entries.find(entry => entry !== added) ?? createEntry(''), added]
  if (insightType === InsightType.SESSION_STATS) return [entries.find(isChosen) ?? entries[0] ?? createEntry('')]
  const cap = eventEntryCap(insightType)
  if (takesAnyEvent(insightType)) return entries.length > 0 ? entries.slice(0, cap) : [createEntry('')]
  // An event that is filters alone stays, also where the chart can't ask about it, but it makes room for those it can.
  const chosen = entries.filter(isChosen)
  const asked = askedRows(insightType, chosen)
  const staying = [...asked, ...chosen.filter(entry => !asked.includes(entry))].slice(0, cap)
  return chosen.filter(entry => staying.includes(entry))
}

/**
 * The form's rows for a kind of chart. A retention that adds up has its two, the one it adds up last, even without an
 * event. A chart of sessions has its one, which holds its measure, and one that takes any event starts on it. The same
 * array comes back when nothing changes, so writing it back ends.
 */
export const rowsFor = (insightType: InsightType, entries: EventFilterEntry[], previousType?: InsightType) => {
  // Unfilled rows of a retention that adds up are placeholders, so they don't become Any event in Trends.
  const fromTotals = previousType === InsightType.RETENTION && rowsMeasure(previousType, entries)
  const rows = fittedRows(insightType, fromTotals && takesAnyEvent(insightType) ? entries.filter(isChosen) : entries)
  return rows.length === entries.length && rows.every((row, i) => row === entries[i]) ? entries : rows
}

/**
 * The rows that a chart asks about. A retention that adds up has both: read back alone, one couldn't say whether it
 * comes first or second. Trends and sessions can ask about any event, and retention can ask about filters alone.
 */
export const askedRows = (insightType: InsightType, entries: EventFilterEntry[]) => {
  if (takesAnyEvent(insightType) || rowsMeasure(insightType, entries)) return entries
  if (insightType === InsightType.SESSION_STATS) return entries.slice(0, 1)
  return entries.filter(insightType === InsightType.RETENTION ? isChosen : ({ kind }) => kind)
}

/** The rows of a retention, the second one measured another way. One alone says who came back, whichever way. */
export const measuredAs = (entries: EventFilterEntry[], { aggregation, retentionMeasure }: RetentionChoice) => {
  const [first, second] = entries
  if (!second) return entries
  const aggregationProperty = aggregation === SUM ? second.aggregationProperty : ''
  const added = ADDED_UP.has(retentionMeasure) ? retentionMeasure : undefined
  return rowsFor(InsightType.RETENTION, [
    first,
    { ...second, aggregation, aggregationProperty, percentile: undefined, retentionMeasure: added },
  ])
}

/** The two rows of a saved retention that adds up. */
export const totalsEntries = (
  retentionMeasure: RetentionMeasure,
  [first = createEntry(''), second = createEntry('')]: EventFilterEntry[],
) => [first, { ...second, retentionMeasure }]
