import { create, createRegistry } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it } from 'vitest'
import {
  file_common_v1_filter_schema,
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import {
  file_shared_profiles_v1_profiles,
  ListRequestSchema,
  ProfileListSort,
  ProfileListSortDirection,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import type { SortDirection, SortTarget } from '@/components/event-filters/sort-options'
import {
  columnHeaderSort,
  DEFAULT_PROFILE_SORT,
  defaultProfileSort,
  flipProfileSort,
  type ProfileSort,
  type ProfileSortColumn,
  profileSortColumns,
  profileSortRequest,
  profileSortValueKind,
  sameProfileSort,
  seenColumnOf,
  sortedTableColumn,
  toProfileSort,
} from './_sort'

const column = (name: ProfileSortColumn, direction: SortDirection = 'desc'): ProfileSort => ({
  key: { kind: 'column', column: name },
  direction,
})
const trait = (property: string, direction: SortDirection = 'desc'): ProfileSort => ({
  key: { kind: 'property', property, source: PropertySource.PROFILE },
  direction,
})
const system = (property: string, direction: SortDirection = 'desc'): ProfileSort => ({
  key: { kind: 'property', property, source: PropertySource.AUTO },
  direction,
})

describe('profileSortRequest', () => {
  it.each([
    [
      'the default',
      column('lastSeen'),
      { sort: ProfileListSort.LAST_SEEN, sortDirection: ProfileListSortDirection.DESCENDING },
    ],
    [
      'first seen, oldest first',
      column('firstSeen', 'asc'),
      { sort: ProfileListSort.FIRST_SEEN, sortDirection: ProfileListSortDirection.ASCENDING },
    ],
    [
      'the last passive event',
      column('lastPassive'),
      { sort: ProfileListSort.LAST_PASSIVE_EVENT, sortDirection: ProfileListSortDirection.DESCENDING },
    ],
    [
      'the last event of any kind, oldest first',
      column('lastEvent', 'asc'),
      { sort: ProfileListSort.LAST_EVENT, sortDirection: ProfileListSortDirection.ASCENDING },
    ],
    ['views', column('views'), { sort: ProfileListSort.PAGEVIEWS, sortDirection: ProfileListSortDirection.DESCENDING }],
    [
      'events',
      column('events'),
      { sort: ProfileListSort.TOTAL_EVENTS, sortDirection: ProfileListSortDirection.DESCENDING },
    ],
    [
      'sessions',
      column('sessions'),
      { sort: ProfileListSort.SESSIONS, sortDirection: ProfileListSortDirection.DESCENDING },
    ],
    [
      'a trait',
      trait('plan', 'asc'),
      {
        sort: ProfileListSort.PROPERTY,
        sortDirection: ProfileListSortDirection.ASCENDING,
        sortProperty: { property: 'plan', source: PropertySource.PROFILE },
      },
    ],
    [
      'a System property',
      system('$country'),
      {
        sort: ProfileListSort.PROPERTY,
        sortDirection: ProfileListSortDirection.DESCENDING,
        sortProperty: { property: '$country', source: PropertySource.AUTO },
      },
    ],
  ])('maps %s onto the request', (_, sort, request) => {
    expect(profileSortRequest(sort)).toStrictEqual(request)
  })

  // The list is a stream, which the transport's own check skips, so these rules first run on the server.
  // A request they refuse fails the whole first page.
  it("maps every sort to a request the server's rules accept", () => {
    const validator = createValidator({
      registry: createRegistry(file_shared_profiles_v1_profiles, file_common_v1_filter_schema),
    })
    const columns: ProfileSortColumn[] = [
      'lastSeen',
      'lastPassive',
      'lastEvent',
      'firstSeen',
      'views',
      'events',
      'sessions',
    ]
    const sorts = [
      ...columns.flatMap(name => [column(name, 'asc'), column(name, 'desc')]),
      trait('plan'),
      trait('address.city'),
      system('$country'),
      system('$osVersion'),
    ]
    for (const sort of sorts) {
      const result = validator.validate(ListRequestSchema, create(ListRequestSchema, profileSortRequest(sort)))
      expect(result.kind, JSON.stringify(sort)).toBe('valid')
    }

    // The control: the rule is live, so a request it should refuse is refused.
    const bare = validator.validate(ListRequestSchema, create(ListRequestSchema, { sort: ProfileListSort.PROPERTY }))
    expect(bare.kind).toBe('invalid')
  })
})

// + Filter and links both go through this one check, so neither can ask for a sort the server refuses.
describe('toProfileSort', () => {
  const property = (name: string, source: PropertySource): SortTarget => ({ kind: 'property', property: name, source })

  it.each([
    ['an activity column', { kind: 'activity', id: 'views' } as SortTarget, column('views')],
    ['a System property a profile carries', property('$city', PropertySource.AUTO), system('$city')],
    ['a trait', property('plan', PropertySource.PROFILE), trait('plan')],
    ['a nested trait', property('address.city', PropertySource.PROFILE), trait('address.city')],
    ['a trait named with a dollar sign', property('$plan', PropertySource.PROFILE), trait('$plan')],
    ['a trait with a dash and an underscore', property('plan-tier_2', PropertySource.PROFILE), trait('plan-tier_2')],
  ])('accepts %s', (_, target, expected) => {
    expect(toProfileSort(target, 'desc')).toEqual(expected)
  })

  it.each([
    ['a column the server has no sort for', { kind: 'activity', id: 'createTime' } as SortTarget],
    ['a System property profiles do not carry', property('$utmSource', PropertySource.AUTO)],
    ['a trait name under the System source', property('plan', PropertySource.AUTO)],
    ['a trait name with a space', property('first name', PropertySource.PROFILE)],
    ['an empty step', property('a..b', PropertySource.PROFILE)],
    ['a trailing dot', property('a.', PropertySource.PROFILE)],
    ['a leading dot', property('.a', PropertySource.PROFILE)],
    ['a dollar sign after a dot', property('a.$b', PropertySource.PROFILE)],
    ['an empty name', property('', PropertySource.PROFILE)],
    ['an event property', property('plan', PropertySource.CUSTOM)],
    ['a property with no source', property('plan', PropertySource.UNSPECIFIED)],
  ])('refuses %s', (_, target) => {
    expect(toProfileSort(target, 'desc')).toBeUndefined()
  })
})

describe('changing a sort', () => {
  it('starts a header at its first direction, and flips the one in force', () => {
    expect(columnHeaderSort(column('lastSeen'), 'views')).toEqual(column('views', 'desc'))
    expect(columnHeaderSort(column('lastSeen'), 'lastSeen')).toEqual(column('lastSeen', 'asc'))
    expect(columnHeaderSort(column('views', 'desc'), 'views')).toEqual(column('views', 'asc'))
    expect(columnHeaderSort(trait('plan', 'asc'), 'lastSeen')).toEqual(column('lastSeen', 'desc'))
  })

  it('flips the direction and nothing else', () => {
    expect(flipProfileSort(trait('plan', 'asc'))).toEqual(trait('plan', 'desc'))
    expect(flipProfileSort(column('views', 'desc'))).toEqual(column('views', 'asc'))
  })

  it('compares sorts by value', () => {
    expect(sameProfileSort(trait('plan'), trait('plan'))).toBe(true)
    expect(sameProfileSort(column('views'), column('views'))).toBe(true)
    expect(sameProfileSort(DEFAULT_PROFILE_SORT, column('lastSeen', 'desc'))).toBe(true)

    expect(sameProfileSort(column('views', 'asc'), column('views', 'desc'))).toBe(false)
    expect(sameProfileSort(column('views'), column('events'))).toBe(false)
    expect(sameProfileSort(trait('plan'), trait('seats'))).toBe(false)
    expect(sameProfileSort(trait('$country'), system('$country'))).toBe(false)
  })
})

// A list by event leads with each person's number, and any other list with who was here last.
describe('defaultProfileSort', () => {
  it('is the number while the list is by event, highest first, and last seen otherwise', () => {
    expect(defaultProfileSort(true)).toEqual(column('event', 'desc'))
    expect(defaultProfileSort(false)).toEqual(DEFAULT_PROFILE_SORT)
    expect(profileSortRequest(defaultProfileSort(true))).toEqual({
      sort: ProfileListSort.EVENT,
      sortDirection: ProfileListSortDirection.DESCENDING,
    })
  })

  // + Filter's Activity group is there without an event too.
  it("isn't offered in + Filter", () => {
    expect(profileSortColumns().map(({ id }) => id)).toEqual(['lastSeen', 'firstSeen', 'views', 'events', 'sessions'])
  })
})

// Three sorts share the Last Seen column, so the page asks which of them is in force.
describe('seenColumnOf', () => {
  it.each([
    ['active events', 'lastSeen', column('lastSeen')],
    ['passive events', 'lastPassive', column('lastPassive', 'asc')],
    ['all events', 'lastEvent', column('lastEvent')],
    ['another column', undefined, column('firstSeen')],
    ['a trait of the same name', undefined, trait('lastSeen')],
  ])('reads a sort by %s as %s', (_, expected, sort) => {
    expect(seenColumnOf(sort)).toBe(expected)
  })
})

describe('sortedTableColumn', () => {
  it.each([
    ['views', 'views', column('views')],
    ["the event's number", 'event', column('event')],
    ['first seen', 'firstSeen', column('firstSeen', 'asc')],
    ['$country', 'country', system('$country')],
    ['$region', 'country', system('$region')],
    ['$city', 'country', system('$city')],
    ['$browser', 'platform', system('$browser')],
    ['$browserVersion', 'platform', system('$browserVersion')],
    ['$os', 'platform', system('$os')],
    ['$osVersion', 'platform', system('$osVersion')],
    ['$device', 'platform', system('$device')],
    ['a trait', 'trait', trait('plan')],
    // A trait can share a System property's name; the table has no column showing its values.
    ['a trait named $country', 'trait', trait('$country')],
  ])('marks %s in the %s column', (_, expected, sort) => {
    expect(sortedTableColumn(sort)).toBe(expected)
  })
})

describe('profileSortValueKind', () => {
  const schema = create(GetFilterSchemaResponseSchema, {
    profilePropertyKeys: [{ name: 'seats', valueType: PropertyValueType.INTEGER }],
  })

  it('reads a column by what it holds and a property by its schema entry', () => {
    expect(profileSortValueKind(column('views'), null)).toBe('number')
    expect(profileSortValueKind(column('firstSeen'), null)).toBe('date')
    expect(profileSortValueKind(trait('seats'), schema)).toBe('number')
  })

  // Until the schema arrives a trait's type is unknown, and it reads as text.
  it('reads a property as text until its schema entry is known', () => {
    expect(profileSortValueKind(trait('seats'), null)).toBe('text')
    expect(profileSortValueKind(trait('plan'), schema)).toBe('text')
  })
})
