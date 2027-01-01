import { create, toJsonString } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { propertyOwner } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoEventFilters } from '@/components/event-filters/filter-proto'
import { createEntry } from '@/hooks/use-event-filters'
import { filterQuerySearch, readFilterQueryParams, replaceUrlIfChanged } from '@/hooks/use-filter-query-params'
import { sameEvent } from '@/pages/routegen/goals/same-event'
import { readsBotOnlyData } from './crawlers'
import { limitViolation } from './query-limits'

// The most that the server keeps of a goal's event, or of a saved event's together, as JSON. None of the proto's rules
// says so.
const MAX_BYTES = 8 * 1024
const bytesOf = (event: EventFilter) => new TextEncoder().encode(toJsonString(EventFilterSchema, event)).length

/**
 * Why the server would refuse a goal's event, an idea's, or all of a saved event's, for their size: in words, or
 * undefined where it takes them.
 */
export const sizeViolation = (...events: EventFilter[]) => {
  const sentence = events.map(event => limitViolation(EventFilterSchema, event)).find(Boolean)
  const bytes = events.reduce((sum, event) => sum + bytesOf(event), 0)
  if (sentence || bytes <= MAX_BYTES) return sentence
  return t`The filters are too long. Use fewer or shorter values.`
}

/**
 * Whether a goal, or what an idea is about, can be exactly this event. None goes by what a person is or by the visit it
 * was in, and none counts bots. The server refuses one with more filters or longer ones than it takes.
 */
export const canBeGoal = (event: EventFilter) =>
  !event.filters.some(({ source }) => propertyOwner(source)) &&
  !readsBotOnlyData([event.kind], event.filters) &&
  !sizeViolation(event) &&
  // Reading an address drops a filter that this build doesn't know, such as one with a newer operator, and the form
  // would open with a wider event than the one that led there.
  sameEvent(readGivenEvent(givenIn(event)), event)

// Behind the hash, which no browser sends to a server, since a filter's value can be personal.
const givenIn = ({ kind, filters }: EventFilter) => {
  const eventFilters = [createEntry(kind, { filters: filters.map(fromProtoFilter) })]
  const search = filterQuerySearch(new URL(window.location.origin), { eventFilters, propFilters: [] })
  return `#${search.slice(1)}`
}

/** The Goals page with an event filled in the form of a new goal. */
export const goalHref = (event: EventFilter) => `/goals${givenIn(event)}`

/** The Ideas page with an event filled in the sentence of a new idea. */
export const ideaHref = (event: EventFilter) => `/ideas${givenIn(event)}`

/** The event that an address of either page fills in, if any. */
export const readGivenEvent = (hash = window.location.hash): EventFilter | undefined => {
  const event = toProtoEventFilters(readFilterQueryParams(hash.slice(1)).eventFilters).at(0)
  return event && create(EventFilterSchema, event)
}

/** Takes it out of the address, which gives it once: a reload or the way back would open the form again. */
export const dropGivenEvent = () => {
  const url = new URL(window.location.href)
  url.hash = ''
  replaceUrlIfChanged(url)
}
