import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { z } from 'zod'
import { type GetFilterSchemaResponse, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventExplorerSort, EventExplorerSortDirection } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { getPropertyMeta } from '@/components/event-filters/filter-operators'
import {
  type SortDirection,
  type SortTarget,
  type SortValueKind,
  sortDirections,
  sortValueKind,
} from '@/components/event-filters/sort-options'
import { rangeDurationMs } from '@/lib/granularity'
import { i18n } from '@/lib/language'

// The page's one sort. The headers, the chip, + Filter and the URL all read and change this value, so they
// can't disagree. The server does the sorting. A time sort pages on the server's tokens; any other sort
// arrives as its top SORTED_EVENTS_LIMIT in one response, which the page shows EVENT_PAGE_SIZE at a time.

// The table's columns that sort by their own value.
export type EventSortColumn = 'time' | 'event'

export type EventSortKey = { kind: 'column'; column: EventSortColumn } | { kind: 'property'; property: string }

export type EventSort = { key: EventSortKey; direction: SortDirection }

// The System properties the server keeps in columns of their own, the only ones it sorts by, and where the
// table shows each: in Location, in Platform, or in a column the page adds while the sort is on. Anything
// kept in a map, every custom property and the rest of the System ones, has no sort: reading one means
// unpacking the map of every event in range.
export const EVENT_SORT_PROPERTIES: Readonly<Record<string, 'location' | 'platform' | 'added'>> = {
  $country: 'location',
  $region: 'location',
  $city: 'location',
  $browser: 'platform',
  $browserVersion: 'platform',
  $os: 'platform',
  $osVersion: 'platform',
  $device: 'platform',
  $platform: 'platform',
  $bot_score: 'added',
  $verified_bot: 'added',
  $mobile: 'added',
  $url: 'added',
  $utmSource: 'added',
  $utmMedium: 'added',
  $utmCampaign: 'added',
  $pathname: 'added',
  $hostname: 'added',
  $referrer: 'added',
  $referrerDomain: 'added',
  $channel: 'added',
  $locale: 'added',
  $screenSize: 'added',
  $utmTerm: 'added',
  $utmContent: 'added',
  $pageTitle: 'added',
  $bot: 'added',
  $bot_reason: 'added',
  $passive: 'added',
}

// The fields whose values run long, which the server sorts by only over at most 361 hours: over all time a sort
// by one took seconds. Its rule (event_explorer.sort_property_range) states the same list and the same span.
const RANGE_CAPPED_PROPERTIES: ReadonlySet<string> = new Set([
  '$url',
  '$pathname',
  '$referrer',
  '$pageTitle',
  '$browserVersion',
  '$city',
  '$osVersion',
])
// Last 14 days starts at a local midnight, so it runs up to 15 days, and an hour more on a day the clocks go back.
const CAPPED_SORT_MAX_RANGE_MS = 361 * 60 * 60 * 1000

// A time sort's page, as the server pages it.
export const EVENT_PAGE_SIZE = 100

// How many events any other sort loads: the most the server returns for one, which is all it returns. A
// cursor on any other order would scan the whole range again for every page, so the list stops here.
export const SORTED_EVENTS_LIMIT = 200

const COLUMNS: Record<
  EventSortColumn,
  { label: MessageDescriptor; valueKind: SortValueKind; sort: EventExplorerSort }
> = {
  time: { label: msg`Time`, valueKind: 'date', sort: EventExplorerSort.TIME },
  event: { label: msg`Event`, valueKind: 'text', sort: EventExplorerSort.KIND },
}

// Newest first, the only order the list had before it could sort.
export const DEFAULT_EVENT_SORT: EventSort = { key: { kind: 'column', column: 'time' }, direction: 'desc' }

export const sameEventSort = (a: EventSort, b: EventSort) => {
  if (a.direction !== b.direction) return false
  if (a.key.kind === 'column' && b.key.kind === 'column') return a.key.column === b.key.column
  if (a.key.kind === 'property' && b.key.kind === 'property') return a.key.property === b.key.property
  return false
}

export const flipEventSort = (sort: EventSort): EventSort => ({
  ...sort,
  direction: sort.direction === 'asc' ? 'desc' : 'asc',
})

// Either direction of time pages on the server's tokens; every other sort is one request.
export const isTimeSort = ({ key }: EventSort) => key.kind === 'column' && key.column === 'time'

// A header click: the column in force flips, any other starts where its kind of value reads best.
export const columnHeaderSort = (sort: EventSort, column: EventSortColumn): EventSort => {
  if (sort.key.kind === 'column' && sort.key.column === column) return flipEventSort(sort)
  return { key: { kind: 'column', column }, direction: sortDirections(COLUMNS[column].valueKind)[0] }
}

const isSortColumn = (id: string): id is EventSortColumn => Object.hasOwn(COLUMNS, id)

// The one check of what the list can sort by. + Filter offers a sort only where this returns one, and a link
// is read through it, so neither can send a sort the server refuses: that would fail the whole list. The
// columns come in as activity ids only from a link: + Filter lists no activity sorts here.
export const toEventSort = (target: SortTarget, direction: SortDirection): EventSort | undefined => {
  if (target.kind === 'activity') {
    if (!isSortColumn(target.id)) return undefined
    return { key: { kind: 'column', column: target.id }, direction }
  }

  const { property, source } = target
  if (source !== PropertySource.AUTO || !Object.hasOwn(EVENT_SORT_PROPERTIES, property)) return undefined
  return { key: { kind: 'property', property }, direction }
}

// The table column a sort's arrow sits on.
export const sortedTableColumn = ({ key }: EventSort) => {
  if (key.kind === 'column') return key.column
  if (Object.hasOwn(EVENT_SORT_PROPERTIES, key.property)) return EVENT_SORT_PROPERTIES[key.property]
  return 'added'
}

// What the sort chip names: a column by its header, a property by its own name.
export const eventSortLabel = ({ key }: EventSort) =>
  key.kind === 'column' ? i18n._(COLUMNS[key.column].label) : key.property

// Decides the sort's wording. A property's type comes from the schema, so until that loads it reads as text.
export const eventSortValueKind = ({ key }: EventSort, schema: GetFilterSchemaResponse | null) => {
  if (key.kind === 'column') return COLUMNS[key.column].valueKind
  return sortValueKind(getPropertyMeta(schema, key.property, PropertySource.AUTO)?.valueType)
}

// Why the list can't sort by this property over the range, or null when it can. It names the preset the cap is
// sized for, in the words granularity uses: anything up to 14 days fits. No range is all time, wider than any cap.
export const sortRangeReason = (property: string, range: TimeRange | undefined) => {
  if (!RANGE_CAPPED_PROPERTIES.has(property)) return null
  if (range && rangeDurationMs(range) <= CAPPED_SORT_MAX_RANGE_MS) return null
  return t`Needs a time range of at most 14 days`
}

// The sort a new range leaves: one the range is too wide for drops back to newest first, which any range holds.
export const clampEventSort = (sort: EventSort, range: TimeRange | undefined) => {
  if (sort.key.kind === 'property' && sortRangeReason(sort.key.property, range)) return DEFAULT_EVENT_SORT
  return sort
}

// The request's sort fields. Newest first sends none, so the default request is the one the list always sent,
// and an older server that drops the fields answers it the same. Any other sort states its direction.
export const eventSortRequest = (sort: EventSort) => {
  if (sameEventSort(sort, DEFAULT_EVENT_SORT)) return {}
  const { key } = sort
  const sortDirection =
    sort.direction === 'asc' ? EventExplorerSortDirection.ASCENDING : EventExplorerSortDirection.DESCENDING
  if (key.kind === 'column') return { sort: COLUMNS[key.column].sort, sortDirection }
  return {
    sort: EventExplorerSort.PROPERTY,
    sortDirection,
    sortProperty: { property: key.property, source: PropertySource.AUTO },
  }
}

// The URL's `es` param. Profiles has `sort`, and every page reads and writes both.

const sortParamSchema = z.union([
  z.object({ column: z.string(), dir: z.enum(['asc', 'desc']) }),
  z.object({ property: z.string(), dir: z.enum(['asc', 'desc']) }),
])

const parseJSON = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

// A value the list can't sort by reads as no sort, so the caller can report the link's sort as lost. It goes
// through toEventSort, so a link can't carry a sort + Filter couldn't make. Nor a capped one: the page
// keeps its range out of the URL and opens on Last 30 days, so that sort could never apply.
export const parseEventSortParam = (raw: string) => {
  const parsed = sortParamSchema.safeParse(parseJSON(raw))
  if (!parsed.success) return undefined
  const value = parsed.data
  if ('column' in value) return toEventSort({ kind: 'activity', id: value.column }, value.dir)
  if (RANGE_CAPPED_PROPERTIES.has(value.property)) return undefined
  return toEventSort({ kind: 'property', property: value.property, source: PropertySource.AUTO }, value.dir)
}

// Only a non-default sort is written, so a default-view link never carries one. The page reads it once on
// mount: the URL is how a sort survives opening an event's profile and coming Back.
export const eventSortParamValue = (sort: EventSort) => {
  if (sameEventSort(sort, DEFAULT_EVENT_SORT)) return undefined
  const { key, direction } = sort
  if (key.kind === 'column') return JSON.stringify({ column: key.column, dir: direction })
  // Not written, as it isn't read: see parseEventSortParam.
  if (RANGE_CAPPED_PROPERTIES.has(key.property)) return undefined
  return JSON.stringify({ property: key.property, dir: direction })
}
