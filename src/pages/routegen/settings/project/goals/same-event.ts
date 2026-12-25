import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'

// Not in goal-event.ts, since that brings the rules engine, and the notes on the Overview read the goals too.

// What an event matches. The server reads a field that was left out as an empty one, and a source only to tell what a
// person is from what an event holds.
const matched = ({ kind, filters }: EventFilter) =>
  JSON.stringify([
    kind,
    filters.map(({ property, source, operator, value, values }) => [
      property,
      source === PropertySource.PROFILE,
      operator,
      value,
      values,
    ]),
  ])

// Whether two events match the same, however each was written.
export const sameEvent = (a?: EventFilter, b?: EventFilter) => !!a && !!b && matched(a) === matched(b)
