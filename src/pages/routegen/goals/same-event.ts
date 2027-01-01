import { type EventFilter, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { propertyOwner } from '@/components/event-filters/filter-model'

// Not in goal-event.ts, since that brings the rules engine, and the notes on the Overview read the goals too.

const LISTS = [FilterOperator.IN, FilterOperator.NOT_IN]

// What an event matches. The server reads a field that was left out as an empty one, and a source only to tell whose
// property it is. Neither the order of a list nor that of the filters says anything.
export const eventKey = ({ kind, filters }: EventFilter) =>
  JSON.stringify([
    kind,
    ...filters
      .map(({ property, source, operator, value, values }) =>
        JSON.stringify([
          property,
          propertyOwner(source),
          operator,
          value,
          LISTS.includes(operator) ? [...values].sort() : values,
        ]),
      )
      .sort(),
  ])

// Whether two events match the same, however each was written.
export const sameEvent = (a?: EventFilter, b?: EventFilter) => !!a && !!b && eventKey(a) === eventKey(b)
