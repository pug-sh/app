import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { z } from 'zod'
import { type GetFilterSchemaResponse, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProfileListSort, ProfileListSortDirection } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { getPropertyMeta } from '@/components/event-filters/filter-operators'
import {
  type SortActivityOption,
  type SortDirection,
  type SortTarget,
  type SortValueKind,
  sortDirections,
  sortValueKind,
} from '@/components/event-filters/sort-options'
import { i18n } from '@/lib/language'
import { PROPERTY_NAME } from '@/lib/query-limits'

// The page's one sort. The headers, the chip, + Filter and the URL all read and change this value, so they
// can't disagree. The server does the sorting: the list is paged on its sort key, so ordering the loaded
// rows here would only reorder one page.

// Three sorts share the table's Last Seen column: by the last active event, which is when somebody was last here, by the
// last passive one, which came in without them, and by whichever was later.
export type SeenColumn = 'lastSeen' | 'lastPassive' | 'lastEvent'

// The table's activity columns, each a sort of its own on the server. 'event' is what each person did of the event the
// list is about, so it sorts only while there is one.
export type ProfileSortColumn = SeenColumn | 'firstSeen' | 'views' | 'events' | 'sessions' | 'event'

export type ProfileSortKey =
  | { kind: 'column'; column: ProfileSortColumn }
  | { kind: 'property'; property: string; source: PropertySource.AUTO | PropertySource.PROFILE }

export type ProfileSort = { key: ProfileSortKey; direction: SortDirection }

// The System properties a profile carries, from its latest activity, and the table column that shows each.
// The server sorts by these and refuses any other System name.
export const PROFILE_AUTO_PROPERTIES: Readonly<Record<string, 'country' | 'platform'>> = {
  $browser: 'platform',
  $browserVersion: 'platform',
  $os: 'platform',
  $osVersion: 'platform',
  $device: 'platform',
  $country: 'country',
  $region: 'country',
  $city: 'country',
}

const COLUMNS: Record<
  ProfileSortColumn,
  { label: MessageDescriptor; valueKind: SortValueKind; sort: ProfileListSort }
> = {
  lastSeen: { label: msg`Last seen`, valueKind: 'date', sort: ProfileListSort.LAST_SEEN },
  lastPassive: { label: msg`Last passive`, valueKind: 'date', sort: ProfileListSort.LAST_PASSIVE_EVENT },
  lastEvent: { label: msg`Last event`, valueKind: 'date', sort: ProfileListSort.LAST_EVENT },
  firstSeen: { label: msg`First seen`, valueKind: 'date', sort: ProfileListSort.FIRST_SEEN },
  views: { label: msg`Views`, valueKind: 'number', sort: ProfileListSort.PAGEVIEWS },
  events: { label: msg`Events`, valueKind: 'number', sort: ProfileListSort.TOTAL_EVENTS },
  sessions: { label: msg`Sessions`, valueKind: 'number', sort: ProfileListSort.SESSIONS },
  event: { label: msg`Event`, valueKind: 'number', sort: ProfileListSort.EVENT },
}

// In the order + Filter's Activity group lists them. Their labels also name a column sort in the chip.
export const profileSortColumns = () =>
  (['lastSeen', 'firstSeen', 'views', 'events', 'sessions'] as const).map(
    (id): SortActivityOption & { id: ProfileSortColumn } => ({
      id,
      label: i18n._(COLUMNS[id].label),
      valueKind: COLUMNS[id].valueKind,
    }),
  )

// Most recently active first. The server's own default, create time, can leave someone who was active a
// minute ago several pages down.
export const DEFAULT_PROFILE_SORT: ProfileSort = { key: { kind: 'column', column: 'lastSeen' }, direction: 'desc' }

// A list about an event leads with who did it most.
const EVENT_SORT: ProfileSort = { key: { kind: 'column', column: 'event' }, direction: 'desc' }

export const defaultProfileSort = (byEvent: boolean) => (byEvent ? EVENT_SORT : DEFAULT_PROFILE_SORT)

export const sameProfileSort = (a: ProfileSort, b: ProfileSort) => {
  if (a.direction !== b.direction) return false
  if (a.key.kind === 'column' && b.key.kind === 'column') return a.key.column === b.key.column
  if (a.key.kind === 'property' && b.key.kind === 'property') {
    return a.key.property === b.key.property && a.key.source === b.key.source
  }
  return false
}

export const flipProfileSort = (sort: ProfileSort): ProfileSort => ({
  ...sort,
  direction: sort.direction === 'asc' ? 'desc' : 'asc',
})

// What the sort chip names: a column by its label, a property by its own name.
export const profileSortLabel = ({ key }: ProfileSort) =>
  key.kind === 'column' ? i18n._(COLUMNS[key.column].label) : key.property

// A header click: the column in force flips, any other starts where its kind of value reads best.
export const columnHeaderSort = (sort: ProfileSort, column: ProfileSortColumn): ProfileSort => {
  if (sort.key.kind === 'column' && sort.key.column === column) return flipProfileSort(sort)
  return { key: { kind: 'column', column }, direction: sortDirections(COLUMNS[column].valueKind)[0] }
}

const isSortColumn = (id: string): id is ProfileSortColumn => Object.hasOwn(COLUMNS, id)

// The one check of what the list can sort by. + Filter offers a sort only where this returns one, and a link
// is read through it, so neither can send a sort the server refuses: that would fail the whole first page.
export const toProfileSort = (target: SortTarget, direction: SortDirection): ProfileSort | undefined => {
  if (target.kind === 'activity') {
    if (!isSortColumn(target.id)) return undefined
    return { key: { kind: 'column', column: target.id }, direction }
  }

  const { property, source } = target
  if (source === PropertySource.AUTO && Object.hasOwn(PROFILE_AUTO_PROPERTIES, property)) {
    return { key: { kind: 'property', property, source }, direction }
  }
  if (source === PropertySource.PROFILE && PROPERTY_NAME.test(property)) {
    return { key: { kind: 'property', property, source }, direction }
  }
  return undefined
}

// By which events the list goes by when somebody was last seen, or undefined when it goes by something else.
export const seenColumnOf = ({ key }: ProfileSort): SeenColumn | undefined => {
  if (key.kind !== 'column') return undefined
  const { column } = key
  return column === 'lastSeen' || column === 'lastPassive' || column === 'lastEvent' ? column : undefined
}

// The table column a sort's arrow sits on. A trait has no column of its own, so the page adds one.
export const sortedTableColumn = (sort: ProfileSort) => {
  const { key } = sort
  if (key.kind === 'column') return key.column
  if (key.source === PropertySource.AUTO && Object.hasOwn(PROFILE_AUTO_PROPERTIES, key.property)) {
    return PROFILE_AUTO_PROPERTIES[key.property]
  }
  return 'trait'
}

// Decides the sort's wording. A property's type comes from the schema, so until that loads it reads as text.
export const profileSortValueKind = (sort: ProfileSort, schema: GetFilterSchemaResponse | null) => {
  const { key } = sort
  if (key.kind === 'column') return COLUMNS[key.column].valueKind
  return sortValueKind(getPropertyMeta(schema, key.property, key.source)?.valueType)
}

// The request's sort fields. The direction is always stated, never left to the server's default.
export const profileSortRequest = (sort: ProfileSort) => {
  const { key } = sort
  const sortDirection =
    sort.direction === 'asc' ? ProfileListSortDirection.ASCENDING : ProfileListSortDirection.DESCENDING
  if (key.kind === 'column') return { sort: COLUMNS[key.column].sort, sortDirection }
  return {
    sort: ProfileListSort.PROPERTY,
    sortDirection,
    sortProperty: { property: key.property, source: key.source },
  }
}

// The URL's `sort` param.

const sortParamSchema = z.union([
  z.object({ column: z.string(), dir: z.enum(['asc', 'desc']) }),
  z.object({ property: z.string(), source: z.number(), dir: z.enum(['asc', 'desc']) }),
])

// Links from before a sort had a direction named a seen column, newest first.
const LEGACY_PARAMS: Readonly<Record<string, ProfileSortColumn>> = { last_seen: 'lastSeen', first_seen: 'firstSeen' }

const parseJSON = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

// A value the list can't sort by reads as no sort, so the caller can report the link's sort as lost. It goes
// through toProfileSort, so a link can't carry a sort + Filter couldn't make. byEvent says whether the link names an
// event, since the server refuses a sort by one it wasn't given.
export const parseProfileSortParam = (raw: string, byEvent: boolean) => {
  if (Object.hasOwn(LEGACY_PARAMS, raw)) {
    return toProfileSort({ kind: 'activity', id: LEGACY_PARAMS[raw] }, 'desc')
  }

  const parsed = sortParamSchema.safeParse(parseJSON(raw))
  if (!parsed.success) return undefined
  const value = parsed.data
  if ('column' in value) {
    if (value.column === 'event' && !byEvent) return undefined
    return toProfileSort({ kind: 'activity', id: value.column }, value.dir)
  }
  return toProfileSort({ kind: 'property', property: value.property, source: value.source }, value.dir)
}

// Only a non-default sort is written, like the bots toggle's param, so a default-view link never accumulates
// one. The page reads it once on mount: the URL is how a sort survives opening a profile and coming Back.
export const profileSortParamValue = (sort: ProfileSort, byEvent: boolean) => {
  if (sameProfileSort(sort, defaultProfileSort(byEvent))) return undefined
  const { key, direction } = sort
  if (key.kind === 'column') return JSON.stringify({ column: key.column, dir: direction })
  return JSON.stringify({ property: key.property, source: key.source, dir: direction })
}
