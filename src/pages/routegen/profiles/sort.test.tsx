import { create, type JsonObject } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { ProfileListSort, ProfileListSortDirection, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { refusedBecause } from '@/test/rpc-errors'

const { list, getFilterSchema } = vi.hoisted(() => ({ list: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Profiles = (await import('./index.page')).default

// A row is an id, or an id with the traits the sorted trait column reads.
type Row = string | { id: string; properties: JsonObject }
const profileOf = (row: Row) => create(ProfileSchema, typeof row === 'string' ? { id: row } : row)

const page = (profiles: Row[], nextPageToken: string) =>
  (async function* () {
    yield { profiles: profiles.map(profileOf), nextPageToken }
  })()

// A page that answers only once released, so a test can land it after the page has moved on.
const heldPage = (profiles: string[], nextPageToken: string) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const stream = (async function* () {
    await gate
    yield { profiles: profiles.map(id => create(ProfileSchema, { id })), nextPageToken }
  })()
  return { stream, release }
}

const argOf = (call: number) => list.mock.calls[call][0]
const sortParam = () => new URLSearchParams(window.location.search).get('sort')
const header = (name: string) => screen.getByRole('columnheader', { name })
// The chip's direction button is named by what it shows, then what a click changes it to.
const chipDirection = (phrase: string) => screen.getByRole('button', { name: new RegExp(`^${phrase},`) })
const removeSort = () => screen.getByRole('button', { name: 'Remove sort' })
const listed = (id: string) => waitFor(() => expect(screen.getAllByText(id).length).toBeGreaterThan(0))
const SORT_EVENT = { featureId: 'profiles.sort', featureName: 'Sort profiles' }

beforeEach(() => {
  vi.restoreAllMocks()
  list.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  vi.mocked(trackFeature).mockClear()
  window.history.replaceState(null, '', '/profiles')
  getDefaultStore().set(includeBotsAtom, false)
})

describe('profiles sort', () => {
  // The list is paged on the server, so its order is whatever the request names. Without a sort the
  // server falls back to create time, and someone active a minute ago can sit pages down. The default
  // needs no chip: the Last Seen header's arrow already says it.
  it('asks for the most recently active people first, with no chip', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    expect(argOf(0).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(argOf(0).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(0).sortProperty).toBeUndefined()
    expect(argOf(0).pageToken).toBe('')
    expect(header('Last Seen').getAttribute('aria-sort')).toBe('descending')
    // Only the active column claims a sort, or a screen reader announces both as sorted.
    expect(header('First Seen').hasAttribute('aria-sort')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
  })

  // A page token is bound to the sort it was issued under: the server rejects it under another. A sort
  // change must restart from page one.
  it.each([
    ['Views', ProfileListSort.PAGEVIEWS],
    ['Events', ProfileListSort.TOTAL_EVENTS],
    ['Sessions', ProfileListSort.SESSIONS],
    ['First Seen', ProfileListSort.FIRST_SEEN],
  ])('sorts by %s from page one, highest or newest first', async (name, expected) => {
    list.mockImplementationOnce(() => page(['anon-a', 'anon-b'], 'T1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    list.mockImplementationOnce(() => page(['anon-c'], 'T2'))
    fireEvent.click(screen.getByRole('button', { name }))
    await waitFor(() => expect(screen.queryAllByText('anon-a')).toHaveLength(0))

    expect(argOf(1).sort).toBe(expected)
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(1).pageToken).toBe('')
    expect(header(name).getAttribute('aria-sort')).toBe('descending')
    expect(trackFeature).toHaveBeenCalledOnce()
    expect(trackFeature).toHaveBeenCalledWith(SORT_EVENT)
  })

  it('pages on under the clicked sort', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], 'T1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    list.mockImplementationOnce(() => page(['anon-c'], 'T2'))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await listed('anon-c')

    list.mockImplementationOnce(() => page(['anon-d'], ''))
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(argOf(2).sort).toBe(ProfileListSort.PAGEVIEWS)
    expect(argOf(2).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(2).pageToken).toBe('T2')
  })

  it('flips the order on a second click of its header', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(header('Views').getAttribute('aria-sort')).toBe('descending'))

    list.mockImplementationOnce(() => page(['anon-c'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(argOf(2).sort).toBe(ProfileListSort.PAGEVIEWS)
    expect(argOf(2).sortDirection).toBe(ProfileListSortDirection.ASCENDING)
    await waitFor(() => expect(header('Views').getAttribute('aria-sort')).toBe('ascending'))
    expect(trackFeature).toHaveBeenCalledTimes(2)
  })

  // The default's own header is the way to see who has been away longest.
  it('flips the default to oldest first from its header', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Last Seen' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.ASCENDING)
    await waitFor(() => expect(removeSort()).toBeTruthy())
    expect(within(removeSort().parentElement as HTMLElement).getByText('Last seen')).toBeTruthy()
    expect(chipDirection('Oldest first')).toBeTruthy()
  })

  // The chip keeps the sort on screen once the header has scrolled away, among the filters it shapes the
  // list with, and takes the same path as a header click.
  it('shows a header sort as a chip that flips and removes it', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(removeSort()).toBeTruthy())
    expect(within(removeSort().parentElement as HTMLElement).getByText('Views')).toBeTruthy()
    expect(chipDirection('Highest first')).toBeTruthy()
    const chipBeforeFilter = removeSort().compareDocumentPosition(screen.getByText('Filter'))
    expect(chipBeforeFilter & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    list.mockImplementationOnce(() => page(['anon-c'], ''))
    fireEvent.click(chipDirection('Highest first'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(argOf(2).sort).toBe(ProfileListSort.PAGEVIEWS)
    expect(argOf(2).sortDirection).toBe(ProfileListSortDirection.ASCENDING)
    await waitFor(() => expect(chipDirection('Lowest first')).toBeTruthy())

    list.mockImplementationOnce(() => page(['anon-d'], ''))
    fireEvent.click(removeSort())
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4))
    expect(argOf(3).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(argOf(3).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull())
    await waitFor(() => expect(sortParam()).toBeNull())
    expect(trackFeature).toHaveBeenCalledTimes(3)
  })

  // The headers stay clickable while a Load more is in flight. If its answer lands after the sort
  // changed, appending it would mix the old sort's rows in and leave a token the server refuses.
  // Like the headers, the chip shows its direction as an arrow. The words are its tooltip and its name.
  it('shows the chip direction as an arrow, worded on hover', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(chipDirection('Highest first').textContent).toBe('↓'))
    expect(chipDirection('Highest first').getAttribute('title')).toBe('Highest first, sort Lowest first instead')

    list.mockImplementationOnce(() => page(['anon-c'], ''))
    fireEvent.click(chipDirection('Highest first'))
    await waitFor(() => expect(chipDirection('Lowest first').textContent).toBe('↑'))
  })

  it('drops a Load more that lands after the sort changed', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], 'T-last-1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    const stale = heldPage(['anon-stale'], 'T-last-2')
    list.mockImplementationOnce(() => stale.stream)
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))

    list.mockImplementationOnce(() => page(['anon-c'], 'T-views-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    await act(async () => {
      stale.release()
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(screen.queryAllByText('anon-stale')).toHaveLength(0)

    list.mockImplementationOnce(() => page(['anon-d'], ''))
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4))
    expect(argOf(3).sort).toBe(ProfileListSort.PAGEVIEWS)
    expect(argOf(3).pageToken).toBe('T-views-1')
  })

  // The server refuses a page token it can't seek on (one an older server minted, met across a
  // deploy). Resending it is refused again, so Retry has to start over from the first page, and the
  // toast mustn't hand a dashboard user the API's wording.
  it('retries a refused page token from the first page', async () => {
    const toastError = vi.spyOn(toast, 'error')
    list.mockImplementationOnce(() => page(['anon-a'], 'T1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    list.mockImplementationOnce(() => {
      throw new ConnectError(
        'page token was issued for a different sort; restart from an empty token to change it',
        Code.InvalidArgument,
      )
    })
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    expect(toastError).toHaveBeenCalledOnce()
    expect(String(toastError.mock.calls[0][0])).not.toMatch(/token/)

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(argOf(2).pageToken).toBe('')
    expect(argOf(2).sort).toBe(ProfileListSort.LAST_SEEN)
  })

  // Opening a profile and coming Back remounts the page. Filters come back from the URL, so a sort that
  // didn't would put the list back in another order under the same filters. A link from before a sort had
  // a direction still opens sorted, and is rewritten in the one form the page writes.
  it.each([
    [
      '{"column":"views","dir":"asc"}',
      ProfileListSort.PAGEVIEWS,
      ProfileListSortDirection.ASCENDING,
      'Views',
      'ascending',
      '{"column":"views","dir":"asc"}',
    ],
    [
      'first_seen',
      ProfileListSort.FIRST_SEEN,
      ProfileListSortDirection.DESCENDING,
      'First Seen',
      'descending',
      '{"column":"firstSeen","dir":"desc"}',
    ],
  ])('restores %s from the URL', async (raw, sort, direction, name, ariaSort, rewritten) => {
    window.history.replaceState(null, '', `/profiles?${new URLSearchParams({ sort: raw })}`)
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    expect(argOf(0).sort).toBe(sort)
    expect(argOf(0).sortDirection).toBe(direction)
    expect(header(name).getAttribute('aria-sort')).toBe(ariaSort)
    expect(sortParam()).toBe(rewritten)
  })

  // Only a non-default sort is written, like the bots toggle's param, so a default-view link never
  // accumulates one.
  it('writes the sort to the URL and drops it for the default', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')
    expect(sortParam()).toBeNull()

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(sortParam()).toBe('{"column":"views","dir":"desc"}'))

    list.mockImplementationOnce(() => page(['anon-c'], ''))
    fireEvent.click(removeSort())
    await waitFor(() => expect(sortParam()).toBeNull())
  })

  // A link whose sort this page can't use loads the default and says so, like a broken filter.
  it('says so when the link carries a sort it cannot use', async () => {
    const warning = vi.spyOn(toast, 'warning')
    window.history.replaceState(null, '', '/profiles?sort=create_time')
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1))

    expect(argOf(0).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(warning).toHaveBeenCalledWith('Could not restore sort from URL', { id: 'profiles-filter-parse-warning' })
    expect(sortParam()).toBeNull()
  })

  // A person's sort key can move between pages (an identify merging older history moves first seen
  // earlier), so a later page can repeat someone already listed. Keyed by id, a repeated row would
  // render twice under a duplicate key.
  it('lists a person once when a later page repeats them', async () => {
    list.mockImplementationOnce(() => page(['anon-a', 'anon-b'], 'T1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    list.mockImplementationOnce(() => page(['anon-b', 'anon-c'], ''))
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'anon-c' })).toHaveLength(1))
    expect(screen.getAllByRole('link', { name: 'anon-b' })).toHaveLength(1)
  })
})

// Sorting by any property is a step in + Filter. A trait has no column of its own, so the table adds one
// showing its values; a System property is shown by Country or Platform, which takes the arrow.
describe('sorting by a property', () => {
  beforeEach(() => {
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, {
        autoPropertyKeys: [
          { name: '$country', valueType: PropertyValueType.STRING },
          { name: '$osVersion', valueType: PropertyValueType.STRING },
        ],
        profilePropertyKeys: [
          { name: 'plan', valueType: PropertyValueType.STRING },
          { name: 'seats', valueType: PropertyValueType.INTEGER },
        ],
      }),
    )
  })

  const sortFromFilter = async (option: string, sortOption: string) => {
    fireEvent.click(screen.getByText('Filter'))
    fireEvent.click(await screen.findByRole('option', { name: option }))
    fireEvent.click(screen.getByRole('button', { name: sortOption }))
  }
  const openWith = (sort: string) => window.history.replaceState(null, '', `/profiles?${new URLSearchParams({ sort })}`)
  const lastCells = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getAllByRole('cell').at(-1)?.textContent)

  it('sorts by a trait from + Filter', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    await sortFromFilter('plan', 'Sort Z to A')
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sort).toBe(ProfileListSort.PROPERTY)
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(1).sortProperty).toEqual({ property: 'plan', source: PropertySource.PROFILE })
    expect(argOf(1).pageToken).toBe('')

    await waitFor(() => expect(removeSort()).toBeTruthy())
    expect(within(removeSort().parentElement as HTMLElement).getByText('plan')).toBeTruthy()
    expect(chipDirection('Z to A')).toBeTruthy()
    await waitFor(() => expect(sortParam()).toBe('{"property":"plan","source":3,"dir":"desc"}'))
    expect(trackFeature).toHaveBeenCalledOnce()
  })

  it('shows the sorted trait as a last column, which flips and leaves with the sort', async () => {
    const rows: Row[] = [{ id: 'anon-a', properties: { plan: 'pro' } }, 'anon-b']
    list.mockImplementationOnce(() => page(rows, ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(rows, ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(header('Views').getAttribute('aria-sort')).toBe('descending'))

    list.mockImplementationOnce(() => page(rows, ''))
    await sortFromFilter('plan', 'Sort A to Z')
    await waitFor(() => expect(screen.getAllByRole('columnheader').at(-1)).toBe(header('plan')))
    expect(header('plan').getAttribute('aria-sort')).toBe('ascending')
    expect(header('Views').hasAttribute('aria-sort')).toBe(false)
    expect(lastCells()).toEqual(['pro', '\u2013'])

    list.mockImplementationOnce(() => page(rows, ''))
    fireEvent.click(screen.getByRole('button', { name: 'plan' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4))
    expect(argOf(3).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(3).sortProperty).toEqual({ property: 'plan', source: PropertySource.PROFILE })

    list.mockImplementationOnce(() => page(rows, ''))
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'plan' })).toBeNull())
  })

  it.each([
    ['$country', 'Country', 'Platform'],
    ['$osVersion', 'Platform', 'Country'],
  ])('marks %s on %s for a System sort, with no extra column', async (property, marked, other) => {
    openWith(JSON.stringify({ property, source: 1, dir: 'asc' }))
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    expect(argOf(0).sortProperty).toEqual({ property, source: PropertySource.AUTO })
    expect(header(marked).getAttribute('aria-sort')).toBe('ascending')
    expect(header(other).hasAttribute('aria-sort')).toBe(false)
    expect(screen.queryByRole('button', { name: other })).toBeNull()
    expect(screen.getAllByRole('columnheader')).toHaveLength(8)

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    fireEvent.click(screen.getByRole('button', { name: marked }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(argOf(1).sortProperty).toEqual({ property, source: PropertySource.AUTO })
  })

  it('sorts by an activity column from + Filter', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page(['anon-b'], ''))
    await sortFromFilter('Sessions', 'Sort Lowest first')
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sort).toBe(ProfileListSort.SESSIONS)
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.ASCENDING)
    await waitFor(() => expect(header('Sessions').getAttribute('aria-sort')).toBe('ascending'))
  })

  // Picking the sort already in force is not a sort: it would reload page one and drop the loaded pages.
  it('changes nothing when the current sort is picked again', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], 'T1'))
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    await sortFromFilter('Last seen', 'Sort Newest first')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sort Newest first' })).toBeNull())
    expect(list).toHaveBeenCalledTimes(1)
    expect(trackFeature).not.toHaveBeenCalled()
    expect(screen.getByText('Load more profiles')).toBeTruthy()
  })

  // A trait sort can be in force before the schema says what type the trait is: restored from a link, or
  // across a Refresh, which reloads the schema too. The list can't wait on it, and the schema landing changes
  // only the wording.
  it('asks once while the schema arrives for a restored trait sort', async () => {
    let releaseSchema!: () => void
    getFilterSchema.mockImplementation(
      () =>
        new Promise(resolve => {
          releaseSchema = () =>
            resolve(
              create(GetFilterSchemaResponseSchema, {
                profilePropertyKeys: [{ name: 'seats', valueType: PropertyValueType.INTEGER }],
              }),
            )
        }),
    )
    openWith('{"property":"seats","source":3,"dir":"desc"}')
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    expect(argOf(0).sortProperty).toEqual({ property: 'seats', source: PropertySource.PROFILE })
    expect(argOf(0).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(chipDirection('Z to A')).toBeTruthy()

    await act(async () => releaseSchema())
    await waitFor(() => expect(chipDirection('Highest first')).toBeTruthy())
    expect(list).toHaveBeenCalledTimes(1)
    expect(sortParam()).toBe('{"property":"seats","source":3,"dir":"desc"}')
  })

  // A trait the URL check let through can still be one the server refuses. The page says so and
  // keeps the chip, whose remove button is the way back.
  it('recovers from a sort the server refuses on page one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    openWith('{"property":"plan","source":3,"dir":"asc"}')
    list.mockImplementationOnce(() => {
      throw refusedBecause('INVALID_PROFILE_SORT')
    })
    render(<Profiles />)
    await waitFor(() => expect(screen.getByText("Profiles can't be sorted by this property.")).toBeTruthy())
    expect(removeSort()).toBeTruthy()

    list.mockImplementationOnce(() => page(['anon-a'], ''))
    fireEvent.click(removeSort())
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(argOf(1).sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    await listed('anon-a')
  })

  // A trait sort's page token carries the last row's value, which can be a name or an email. It lives in
  // memory only: never in the address bar, where it would land in history and shared links, nor in analytics.
  it('keeps the page token out of the URL and analytics', async () => {
    list.mockImplementationOnce(() => page(['anon-a'], ''))
    render(<Profiles />)
    await listed('anon-a')

    list.mockImplementationOnce(() => page([{ id: 'anon-b', properties: { plan: 'pro' } }], 'tok-plan-pro'))
    await sortFromFilter('plan', 'Sort A to Z')
    await waitFor(() => expect(screen.getByText('Load more profiles')).toBeTruthy())

    list.mockImplementationOnce(() => page(['anon-c'], ''))
    fireEvent.click(screen.getByText('Load more profiles'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(argOf(2).pageToken).toBe('tok-plan-pro')
    expect(window.location.href).not.toContain('tok-plan-pro')
    expect(JSON.stringify(vi.mocked(trackFeature).mock.calls)).not.toContain('tok-plan-pro')
  })
})
