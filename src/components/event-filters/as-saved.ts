import { create } from '@bufbuild/protobuf'
import { EventFilterSchema, type PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { savedKind } from '@/lib/saved-events'
import { eventKey } from '@/pages/routegen/goals/same-event'
import { toProtoFilters } from './filter-proto'

const matches = (filters: PropertyFilter[]) => eventKey(create(EventFilterSchema, { filters }))

/**
 * A chart's row with the saved event that was made from it. A filter that is part of the saved event now leaves the row,
 * and the others go on narrowing it. A sum keeps its property only where each of the events is the row's own: another
 * one may not have it.
 */
export const asSaved = (row: EventFilterEntry, saved: SavedEvent): EventFilterEntry => {
  const counted = new Set(saved.events.flatMap(({ filters }) => filters.map(filter => matches([filter]))))
  const hasProperty = saved.events.every(({ kind }) => kind === row.kind)
  return {
    ...row,
    kind: savedKind(saved),
    filters: row.filters.filter(filter => {
      const { filters } = create(EventFilterSchema, { filters: toProtoFilters([filter]) })
      return !counted.has(matches(filters))
    }),
    aggregationProperty: hasProperty ? row.aggregationProperty : '',
    perKind: undefined,
  }
}
