import { readFilterQueryParams } from '@/hooks/use-filter-query-params'

// What a link asks the Events page for: its events by name, each filter's property with the value it has to have, or
// with the operator of one that takes none, and the time.
export const eventsAsked = (link: HTMLAnchorElement | null) => {
  const { eventFilters, propFilters, timeRange } = readFilterQueryParams(new URL(link?.href ?? '').search)
  return {
    events: eventFilters.map(({ kind }) => kind),
    filters: propFilters.map(filter => [filter.property, 'value' in filter ? filter.value : filter.operator]),
    range: timeRange,
  }
}
