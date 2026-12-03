import { ProfileListSort } from '@/api/genproto/shared/profiles/v1/profiles_pb'

// The table's activity columns. A column sorts once PROFILE_SORTS has an entry for it; views, events
// and sessions wait on the server.
export type ProfileSortColumn = 'views' | 'events' | 'sessions' | 'lastSeen' | 'firstSeen'

type ProfileSortOption = {
  sort: ProfileListSort
  column: ProfileSortColumn
  // Its name in the filter bar's sort chip. The table's headers keep their own.
  label: string
  // Its value in the `sort` URL param.
  param: string
}

// The sorts the profiles list offers. The headers, the sort chip and the URL all read this list.
export const PROFILE_SORTS: readonly ProfileSortOption[] = [
  { sort: ProfileListSort.LAST_SEEN, column: 'lastSeen', label: 'Last seen', param: 'last_seen' },
  { sort: ProfileListSort.FIRST_SEEN, column: 'firstSeen', label: 'First seen', param: 'first_seen' },
]

export const DEFAULT_PROFILE_SORT = ProfileListSort.LAST_SEEN

// A value the list doesn't offer reads as no sort, so the caller can report the link's sort as lost.
export const parseProfileSortParam = (raw: string) => PROFILE_SORTS.find(option => option.param === raw)?.sort

// Only a non-default sort is written, like the bots toggle's param, so a default-view link never
// accumulates one. The page reads it once on mount: the URL is how a sort survives opening a
// profile and coming Back.
export const profileSortParamValue = (sort: ProfileListSort) => {
  if (sort === DEFAULT_PROFILE_SORT) return undefined
  return PROFILE_SORTS.find(option => option.sort === sort)?.param
}
