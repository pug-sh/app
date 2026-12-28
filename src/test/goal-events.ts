import { create } from '@bufbuild/protobuf'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'

// The events the server suggests as goals (internal/core/goals/suggest.go in pug).
export const pageEvent = (...values: string[]) =>
  create(EventFilterSchema, {
    kind: 'page_view',
    filters: [{ property: '$pathname', source: PropertySource.AUTO, operator: FilterOperator.IN, values }],
  })
export const buttonEvent = (value: string) =>
  create(EventFilterSchema, {
    kind: 'click',
    filters: [{ property: 'text', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value }],
  })

// A screen of an app. The server suggests none, and the form has it as an event.
export const screenEvent = (value: string) =>
  create(EventFilterSchema, {
    kind: 'screen_view',
    filters: [{ property: 'screenName', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value }],
  })

// What an event says, to compare two by: a field that was left out reads as an empty one, as it does on the server.
export const plainEvent = ({ kind, filters }: EventFilter) => ({
  kind,
  filters: filters.map(({ property, source, operator, value, values }) => ({
    property,
    source,
    operator,
    value,
    values,
  })),
})
