import { create, toJsonString } from '@bufbuild/protobuf'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { fromProtoFilter, toProtoEventFilters } from '@/components/event-filters/filter-proto'
import { createEntry } from '@/hooks/use-event-filters'
import { filterQuerySearch, readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { readsBotOnlyData } from './crawlers'
import { limitViolation } from './query-limits'

// The most that the server keeps of a goal's event, as JSON. None of the proto's rules says so.
const MAX_BYTES = 8 * 1024
const bytesOf = (event: EventFilter) => new TextEncoder().encode(toJsonString(EventFilterSchema, event)).length

/**
 * Whether a goal can be exactly this event. None goes by what a person is or counts bots, and the server refuses one
 * with more filters or longer ones than it takes.
 */
export const canBeGoal = (event: EventFilter) =>
  event.kind !== '' &&
  !event.filters.some(({ source }) => source === PropertySource.PROFILE) &&
  !readsBotOnlyData([event.kind], event.filters) &&
  !limitViolation(EventFilterSchema, event) &&
  bytesOf(event) <= MAX_BYTES

/** The Goals page with an event filled in the form of a new goal. */
export const goalHref = ({ kind, filters }: EventFilter) => {
  const eventFilters = [createEntry(kind, { filters: filters.map(fromProtoFilter) })]
  return `/goals${filterQuerySearch(new URL(window.location.origin), { eventFilters, propFilters: [] })}`
}

/** The event that an address of the Goals page fills in, if any. */
export const readGoalEvent = (search = window.location.search): EventFilter | undefined => {
  const event = toProtoEventFilters(readFilterQueryParams(search).eventFilters).at(0)
  return event && create(EventFilterSchema, event)
}
