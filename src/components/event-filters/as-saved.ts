import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { savedKind } from '@/lib/saved-events'

/**
 * A chart's row with the saved event that was made from it. What the row says of a property leaves it where the saved
 * event says something of that property now, be it the same or not. The rest goes on narrowing the chart. A sum keeps
 * its property only where each of the events is the row's own: another one may not have it.
 */
export const asSaved = (row: EventFilterEntry, saved: SavedEvent): EventFilterEntry => {
  const said = new Set(saved.events.flatMap(({ filters }) => filters.map(({ property }) => property)))
  const hasProperty = saved.events.every(({ kind }) => kind === row.kind)
  return {
    ...row,
    kind: savedKind(saved),
    // A saved event says nothing of a person, whose properties can have the names of an event's.
    filters: row.filters.filter(({ property, source }) => source === PropertySource.PROFILE || !said.has(property)),
    aggregationProperty: hasProperty ? row.aggregationProperty : '',
    perKind: undefined,
  }
}
