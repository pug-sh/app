import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { type ActiveFilter, createFilter, propertySource } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { filterSubject, picksVisits } from '@/components/event-filters/visit-filters'
import { readPropFiltersParam } from '@/hooks/use-filter-query-params'
import {
  CRAWLER_CATEGORY_PROPERTY,
  CRAWLER_COMPANY_PROPERTY,
  CRAWLER_NAME_PROPERTY,
  CRAWLER_VERIFIED_PROPERTY,
} from '@/lib/crawlers'
import { i18n } from '@/lib/language'
import type { NavEvent } from './traffic-queries'

// Traffic cross-filters reuse the Insights property-filter model wholesale, down to the shared `pf`
// URL param. Same-property values are kept as one filter: EQUALS for one, IN for several. A page can have three: the
// views of it, the visits that began on it and those that ended on it, which only the source tells apart.

// A plain event property, not an auto-property: the Flutter and React Native SDKs both send it as
// `screenName`. The one non-`$` key this view ranks and filters on.
export const SCREEN_NAME_PROPERTY = 'screenName'

const valuesOf = (filter: ActiveFilter) => {
  if (filter.kind === 'single') return [filter.value]
  if (filter.kind === 'multi') return filter.values
  return []
}

const makeFilter = (property: string, source: PropertySource, values: string[]) => {
  if (values.length === 1) return createFilter(property, source, FilterOperator.EQUALS, values[0])
  return createFilter(property, source, FilterOperator.IN, values)
}

// What a website's visits come from.
const VISIT_SOURCES = ['$referrerDomain', '$channel', '$utmSource', '$utmMedium', '$utmCampaign']

// Whether a list here picks visits by it. An app's campaigns don't: they brought its installs, and are on every event.
const isListedVisit = ({ property, source }: ActiveFilter, { kind, name }: NavEvent) => {
  // The server knows visits by these two names alone, whatever a project calls its page views.
  if (name !== kind) return false
  if (kind === 'screen_view') return property === SCREEN_NAME_PROPERTY
  return property === '$pathname' || (source === PropertySource.SESSION_ENTRY && VISIT_SOURCES.includes(property))
}

// Whether a list here ranks what a filter goes by.
const isListed = (filter: ActiveFilter, nav: NavEvent | null) => {
  if (picksVisits(filter)) return !nav || isListedVisit(filter, nav)
  if (filter.source === PropertySource.CUSTOM) return filter.property === SCREEN_NAME_PROPERTY
  return filter.source === PropertySource.AUTO
}

// `pf` is shared with Insights, which legitimately authors filters this view can't show: a NOT_EQUALS
// chips as if it were an inclusion, an is-set narrows every number with no chip to remove it by, and a
// key no panel ranks can't be toggled off at all. Restore only what a panel can undo, warn about the rest.
const isTrafficFilter = (filter: ActiveFilter, nav: NavEvent | null) =>
  isListed(filter, nav) &&
  (filter.operator === FilterOperator.EQUALS || filter.operator === FilterOperator.IN) &&
  valuesOf(filter).length > 0

// A link from before a click on a source picked visits has it as the event's own.
const withVisitSource = (filter: ActiveFilter, nav: NavEvent | null) => {
  if (!nav || filter.source !== PropertySource.AUTO || !VISIT_SOURCES.includes(filter.property)) return filter
  const byVisit = { ...filter, source: PropertySource.SESSION_ENTRY }
  return isListedVisit(byVisit, nav) ? byVisit : filter
}

// Without `nav`, what the project sends isn't known yet, or is neither page views nor screens.
export const readTrafficFilters = (nav: NavEvent | null = null, search?: string) => {
  const { filters, dropped } = readPropFiltersParam(search)
  const seen = new Set<string>()
  const kept = filters
    .map(filter => withVisitSource(filter, nav))
    .filter(filter => {
      const subject = `${filter.source}:${filter.property}`
      if (!isTrafficFilter(filter, nav) || seen.has(subject)) return false
      seen.add(subject)
      return true
    })
  const lost = dropped + filters.length - kept.length
  const parseWarning = plural(lost, {
    one: 'Could not restore # filter from URL',
    other: 'Could not restore # filters from URL',
  })
  return { filters: kept, parseWarning: lost > 0 ? parseWarning : null }
}

// Preserves position; drops the filter entirely when `next` is empty.
const withValues = (filters: readonly ActiveFilter[], existing: ActiveFilter, next: string[]) =>
  filters.flatMap(filter => {
    if (filter !== existing) return [filter]
    if (next.length > 0) return [makeFilter(filter.property, filter.source, next)]
    return []
  })

const findFilter = (filters: readonly ActiveFilter[], property: string, source: PropertySource) =>
  filters.find(filter => filter.property === property && filter.source === source)

// Where a source is left out, the filter is by the event's own property. The backend resolves either kind of those off the
// event, but the source is what a restored `pf` filter round-trips through and what Insights reads to place the key in
// its picker.
export const toggleFilter = (
  filters: readonly ActiveFilter[],
  property: string,
  value: string,
  source = propertySource(property),
) => {
  const existing = findFilter(filters, property, source)
  if (!existing) return [...filters, makeFilter(property, source, [value])]
  const current = valuesOf(existing)
  const next = current.includes(value) ? current.filter(v => v !== value) : [...current, value]
  return withValues(filters, existing, next)
}

// Single-select variant: sets `property` to exactly `value` (replacing any other values it held), or
// clears it when `value` is already its sole selection. For dimensions where only one value makes
// sense at a time: country, since the map is a one-country drilldown.
export const toggleSingleFilter = (
  filters: readonly ActiveFilter[],
  property: string,
  value: string,
  source = propertySource(property),
) => {
  const existing = findFilter(filters, property, source)
  if (!existing) return [...filters, makeFilter(property, source, [value])]
  const current = valuesOf(existing)
  const isSoleValue = current.length === 1 && current[0] === value
  return withValues(filters, existing, isSoleValue ? [] : [value])
}

// Remove a specific value (the filter chip's ✕); a no-op if it isn't active.
export const removeFilter = (
  filters: readonly ActiveFilter[],
  property: string,
  value: string,
  source = propertySource(property),
) => {
  const existing = findFilter(filters, property, source)
  if (!existing) return [...filters]
  return withValues(
    filters,
    existing,
    valuesOf(existing).filter(v => v !== value),
  )
}

// The values currently selected for `property` (empty when it isn't filtered).
export const filterValues = (filters: readonly ActiveFilter[], property: string, source = propertySource(property)) => {
  const existing = findFilter(filters, property, source)
  return existing ? valuesOf(existing) : []
}

export const hasFilter = (
  filters: readonly ActiveFilter[],
  property: string,
  value: string,
  source = propertySource(property),
) => filterValues(filters, property, source).includes(value)

// A breakdown panel drops its own dimension so every value of it stays visible and togglable.
export const filtersExcept = (
  filters: readonly ActiveFilter[],
  exceptProperty = '',
  source = propertySource(exceptProperty),
) => filters.filter(filter => filter.property !== exceptProperty || filter.source !== source)

// One AND group, as the Insights page writes its filters. None in, no groups.
export const filterGroupFields = (filters: readonly ActiveFilter[]) => ({
  filterGroups: filters.length > 0 ? [{ filters: toProtoFilters(filters), operator: LogicalOperator.AND }] : [],
  filterGroupsOperator: LogicalOperator.AND,
})

export const filterChips = (filters: readonly ActiveFilter[]) =>
  filters.flatMap(filter =>
    valuesOf(filter).map(value => ({ property: filter.property, source: filter.source, value })),
  )

/** The filters by the events themselves alone, for a server that knows no visits, with one for each property. */
export const byEventsAlone = (filters: readonly ActiveFilter[]) =>
  filterChips(filters).reduce<ActiveFilter[]>(
    (kept, { property, value }) => (hasFilter(kept, property, value) ? kept : toggleFilter(kept, property, value)),
    [],
  )

const PROPERTY_LABELS: Record<string, MessageDescriptor> = {
  $pathname: msg`Page`,
  [SCREEN_NAME_PROPERTY]: msg`Screen`,
  $referrerDomain: msg`Referrer`,
  $country: msg`Country`,
  $region: msg`Region`,
  $city: msg`City`,
  $browser: msg`Browser`,
  $os: msg`OS`,
  $device: msg`Device`,
  // Distinct from $device: a `pf` link can carry both, and two chips reading "Device" can't be told apart.
  $deviceModel: msg`Device model`,
  $appVersion: msg`App version`,
  $utmSource: msg`Source`,
  $utmMedium: msg`Medium`,
  $utmCampaign: msg`Campaign`,
  [CRAWLER_NAME_PROPERTY]: msg`Crawler`,
  [CRAWLER_COMPANY_PROPERTY]: msg`Company`,
  [CRAWLER_CATEGORY_PROPERTY]: msg`Category`,
  [CRAWLER_VERIFIED_PROPERTY]: msg`Verification`,
}

export const filterPropertyLabel = (property: string, source = propertySource(property)) => {
  if (picksVisits({ source })) return filterSubject({ property, source })
  const label = PROPERTY_LABELS[property]
  return label ? i18n._(label) : property.replace(/^\$/, '')
}
