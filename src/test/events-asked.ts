import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'

// A filter's property with the value it has to have, or with the operator of one that takes none.
const told = (filter: ActiveFilter) => [filter.property, 'value' in filter ? filter.value : filter.operator]

const read = (link: HTMLAnchorElement | null) =>
  readFilterQueryParams(new URL(link?.href ?? '').search, { anyEvent: link?.pathname.endsWith('/profiles') })

// What a link asks the Events page for: its events by name, the filters and the time.
export const eventsAsked = (link: HTMLAnchorElement | null) => {
  const { eventFilters, propFilters, timeRange } = read(link)
  return { events: eventFilters.map(({ kind }) => kind), filters: propFilters.map(told), range: timeRange }
}

// What a link asks the Profiles page for: whoever did these events, each with its filters, and the time.
export const peopleAsked = (link: HTMLAnchorElement | null) => {
  const { eventFilters, timeRange } = read(link)
  return { did: eventFilters.map(({ kind, filters }) => [kind, ...filters.map(told)]), range: timeRange }
}

// That many filters over all of a chart. The Events page takes fewer than an event does on Profiles.
export const manyFilters = (count: number) => ({
  filterGroupsOperator: LogicalOperator.AND,
  filterGroups: [
    {
      operator: LogicalOperator.AND,
      filters: Array.from({ length: count }, (_, i) => ({
        property: `property_${i}`,
        source: PropertySource.CUSTOM,
        operator: FilterOperator.IS_SET,
      })),
    },
  ],
})
