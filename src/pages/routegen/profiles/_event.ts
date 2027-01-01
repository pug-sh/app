import { isFieldSet } from '@bufbuild/protobuf'
import type { CheckCompatibilityResponse } from '@/api/genproto/public/protocol/v1/protocol_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  type Profile,
  ProfileEventSummarySchema,
  ProfileListEventAggregation,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { picksVisits } from '@/components/event-filters/visit-filters'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { defaultRange } from '@/lib/date-presets'
import { compactNumber } from '@/lib/format'
import { toProtoTimeRange } from '@/lib/timestamp'
import { formatValues } from '../insights/value-format'

// A list can be about one event: who did it in its dates, each with a number. It is an entry as Events and Insights
// have them, except that an empty kind asks about any event.

const MEASURES: Partial<Record<AggregationType, ProfileListEventAggregation>> = {
  [AggregationType.SUM]: ProfileListEventAggregation.SUM,
  [AggregationType.AVG]: ProfileListEventAggregation.AVG,
  [AggregationType.MIN]: ProfileListEventAggregation.MIN,
  [AggregationType.MAX]: ProfileListEventAggregation.MAX,
}

// What each person's number is made of. Undefined where it is how often they did the event, as for a tile whose sum
// has no property yet.
export const measureOf = ({ aggregation, aggregationProperty }: EventFilterEntry) => {
  const measure = aggregation === undefined ? undefined : MEASURES[aggregation]
  const property = aggregationProperty?.trim()
  return measure && property ? { aggregation: measure, property } : undefined
}

export const eventConditionRequest = (entry: EventFilterEntry, range: TimeRange) => ({
  event: { kind: entry.kind, filters: toProtoFilters(entry.filters.filter(filter => !picksVisits(filter))) },
  timeRange: toProtoTimeRange(range),
  measure: measureOf(entry),
  // The visits it was in, which the server takes only beside the event.
  propertyFilters: toProtoFilters(entry.filters.filter(picksVisits)),
})

/** Whether a server lists people by the visits an event was in. One from before would list everybody who did it. */
export const canListByVisits = ({ packages }: CheckCompatibilityResponse) =>
  packages.some(({ name, minor }) => name === 'shared.profiles.v1' && minor >= 14)

// The number of each person, in the list's order.
export const eventNumbers = (profiles: Profile[], entry: EventFilterEntry) => {
  if (!measureOf(entry)) return profiles.map(({ eventSummary }) => compactNumber(eventSummary?.count ?? 0))
  // An unset value reads 0, and prints as a dash.
  const values = profiles.map(({ eventSummary }) =>
    eventSummary && isFieldSet(eventSummary, ProfileEventSummarySchema.field.value) ? eventSummary.value : Number.NaN,
  )
  return formatValues(values, undefined, 'full')
}

// The dates for the address: none for the preset the page starts with. Any others go in, so a reload opens on them too.
export const addressRange = (range: TimeRange) => (range.label === defaultRange().label ? undefined : range)
