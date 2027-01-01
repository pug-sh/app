import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { isSavedKind, savedKind } from '@/lib/saved-events'
import type { ActiveFilter } from './filter-model'
import { toProtoFilters } from './filter-proto'

/** What a saved event starts with that is made from a chart's row: nothing where the row has no event of its own. */
export const startOf = ({ kind, filters }: EventFilterEntry) => {
  if (!kind || isSavedKind(kind)) return []
  // What a row says of a person isn't what they did, and the server refuses it here.
  return [createEntry(kind, { filters: filters.filter(({ source }) => source !== PropertySource.PROFILE) })]
}

const keyOf = (filter: ActiveFilter) => JSON.stringify(toProtoFilters([filter]))

/**
 * A chart's row with the saved event that was made from it. `start` is the row as the form began with it. What the form
 * took over leaves the row, whatever has become of it there, so that the chart shows what the form has counted. A sum
 * keeps its property only where each of the events is the row's own: another one may not have it.
 */
export const asSaved = (row: EventFilterEntry, saved: SavedEvent, start: EventFilterEntry): EventFilterEntry => {
  const taken = new Set(startOf(start).flatMap(({ filters }) => filters.map(keyOf)))
  const hasProperty = saved.events.every(({ kind }) => kind === row.kind)
  return {
    ...row,
    kind: savedKind(saved),
    filters: row.filters.filter(filter => !taken.has(keyOf(filter))),
    aggregationProperty: hasProperty ? row.aggregationProperty : '',
    perKind: undefined,
  }
}
