import { clearField, create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { ExplainRequestSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  type EventQuery,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { GRANULARITY_MAX_RANGE_MS } from '@/lib/granularity'
import { isSavedKind } from '@/lib/saved-events'
import { toProtoTimeRange } from '@/lib/timestamp'
import type { GivenFigure } from '../charts/chart-figure'
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../charts/note-ranges'
import { disambiguateLabels } from '../helpers'

export interface Span {
  from: Date
  to: Date
}

// What the server explains: how often one event happened, or how many people did it.
const COUNTS = [AggregationType.UNSPECIFIED, AggregationType.TOTAL, AggregationType.UNIQUE_USERS]
const CHARTS = [InsightType.TRENDS, InsightType.SEGMENTATION]

// The events that a chart counts. One that a formula hides isn't on the chart.
const countedEvents = ({ insightType, events }: InsightQuerySpec) =>
  CHARTS.includes(insightType)
    ? events.filter(({ aggregation, hidden }) => !hidden && COUNTS.includes(aggregation))
    : []

// Those that can be explained, one at a time. The server refuses a saved event.
export const explainableEvents = (spec: InsightQuerySpec) =>
  countedEvents(spec).filter(({ event }) => !isSavedKind(event?.kind))

// The same with the names the chart gives them: a second event of one kind is numbered among all of the chart's.
export const namedEvents = (spec: InsightQuerySpec) => {
  const names = disambiguateLabels(spec.events.map(({ event }) => event?.kind || t`Any event`))
  return explainableEvents(spec).map(event => ({ event, name: names[spec.events.indexOf(event)] }))
}

// Why part of a chart can't be explained, if it can't. The limits are ExplainRequest's own rules: a minute at least, and at
// most a query's caps by the minute and by the hour, and for any other chart 35 days, with an hour more for clocks that go
// back in them.
export const explainBlocked = (
  spec: InsightQuerySpec | undefined,
  granularity: Granularity | undefined,
  { from, to }: Span,
  figure?: GivenFigure,
) => {
  // Only the Overview names its charts, each after what it measures.
  if (spec?.session && figure?.name) return t`Works on Visitors and Pageviews`
  if (!spec || countedEvents(spec).length === 0) return t`Works on event counts and unique users`
  if (explainableEvents(spec).length === 0) return t`Doesn't work on saved events yet`
  const ms = to.getTime() - from.getTime()
  // As a point that has only just begun.
  if (ms < MINUTE_MS) return t`Pick a span of at least a minute`
  const pastCap = granularity !== undefined && ms > GRANULARITY_MAX_RANGE_MS[granularity]
  if (pastCap && granularity === Granularity.MINUTE) return t`Pick at most 6 hours by the minute`
  if (pastCap && granularity === Granularity.HOUR) return t`Pick at most 14 days by the hour`
  return ms > 35 * DAY_MS + HOUR_MS ? t`Pick at most 35 days` : undefined
}

// Asks about one event of a chart, all of its breakdown's values together: the answer has what each one did. With a note
// it is about the days that the server picks for that one, and counts by the day.
export const explainRequest = (
  spec: InsightQuerySpec,
  event: EventQuery,
  granularity: Granularity,
  span: Span,
  annotationId?: string,
) => {
  const asked = { ...spec, events: [event], breakdowns: [], formulas: [] }
  clearField(asked, InsightQuerySpecSchema.field.breakdownLimit)
  const when = annotationId ? { annotationId } : { granularity, timeRange: toProtoTimeRange(span) }
  return create(ExplainRequestSchema, { spec: asked, ...when })
}
