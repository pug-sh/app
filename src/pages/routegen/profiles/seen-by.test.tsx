import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  ListResponseSchema,
  ProfileEventSummarySchema,
  ProfileListSort,
  ProfileListSortDirection,
  ProfileSchema,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'

const { list, getFilterSchema, project } = vi.hoisted(() => ({
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  project: { id: 'p1' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom(() => ({ id: project.id, displayName: 'Test' })),
    projectHeaderAtom: atom(() => ({ 'x-project-id': project.id })),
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

const NOW = new Date('2026-12-03T12:00:00Z')
const MIN = 60_000
const DAY = 86_400_000
const ago = (ms: number) => timestampFromDate(new Date(NOW.getTime() - ms))

// `active` and `passive` are how long ago the last event of each kind was. Without one there was none.
const person = (id: string, { active, passive }: { active?: number; passive?: number }) =>
  create(ProfileSchema, {
    id,
    activity: {
      firstSeen: ago(30 * DAY),
      lastSeen: active === undefined ? undefined : ago(active),
      lastPassiveEventTime: passive === undefined ? undefined : ago(passive),
    },
  })

const ADA = person('ada', { active: 3 * DAY, passive: 2 * MIN })
const BEN = person('ben', { active: MIN, passive: 5 * DAY })
const CAT = person('cat', { passive: 7 * DAY })

type Answer = { people?: (typeof ADA)[]; passive?: boolean; nextPageToken?: string }
const answer = ({ people = [ADA, BEN, CAT], passive = true, nextPageToken = '' }: Answer = {}) =>
  (async function* () {
    yield create(ListResponseSchema, { profiles: people, hasPassiveEvents: passive, nextPageToken })
  })()
const silence = () => (async function* () {})()

const argOf = (call: number) => list.mock.calls[call][0]
const sortParam = () => JSON.parse(new URLSearchParams(window.location.search).get('sort') ?? 'null')
const header = (name: string) => screen.getByRole('columnheader', { name })
const choice = (now: string) => screen.getByRole('button', { name: new RegExp(`^last seen\\s*${now}$`) })
const noChoice = () => expect(screen.queryByRole('button', { name: /^last seen/ })).toBeNull()
const row = (id: string) => screen.getAllByText(id)[0].closest('tr') as HTMLElement
// What a person's row says in the column of this name.
const cell = (id: string, name: string) =>
  within(row(id)).getAllByRole('cell')[screen.getAllByRole('columnheader').indexOf(header(name))].textContent

const open = (address = '') => {
  window.history.replaceState(null, '', `/profiles${address}`)
  return render(
    <Provider store={createStore()}>
      <Profiles />
    </Provider>,
  )
}
const at = (column: string, dir = 'desc') => `?sort=${encodeURIComponent(JSON.stringify({ column, dir }))}`
const listed = (id: string) => waitFor(() => expect(screen.getAllByText(id).length).toBeGreaterThan(0))
const choose = async (from: string, to: string) => {
  const asked = list.mock.calls.length
  fireEvent.click(choice(from))
  fireEvent.click(await screen.findByText(to))
  await waitFor(() => expect(list).toHaveBeenCalledTimes(asked + 1))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  localStorage.clear()
  project.id = 'p1'
  list.mockReset().mockImplementation(() => answer())
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  vi.mocked(trackFeature).mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('by which events somebody was last seen', () => {
  it('goes by active ones first, with who has none last and without a time', async () => {
    open()
    await listed('ada')
    expect(argOf(0).sort).toBe(ProfileListSort.LAST_SEEN)
    expect(choice('Active')).toBeTruthy()
    expect(cell('ada', 'Last Seen')).toContain('3d ago')
    expect(cell('cat', 'Last Seen')).toBe('–')
    expect(sortParam()).toBeNull()
  })

  it('says what each choice is, in the list itself', async () => {
    open()
    await listed('ada')
    fireEvent.click(choice('Active'))
    for (const hint of ['When they were last here', 'When an event last came in without them', 'Whichever was later'])
      expect(await screen.findByText(hint)).toBeTruthy()
  })

  it('lists by the last passive event, and the column says so', async () => {
    list.mockImplementationOnce(() => answer({ nextPageToken: 'T1' }))
    open()
    await listed('ada')
    await choose('Active', 'Passive')

    expect(argOf(1)).toMatchObject({
      sort: ProfileListSort.LAST_PASSIVE_EVENT,
      sortDirection: ProfileListSortDirection.DESCENDING,
      pageToken: '',
    })
    await waitFor(() => expect(choice('Passive')).toBeTruthy())
    expect(header('Last Passive').getAttribute('aria-sort')).toBe('descending')
    expect(screen.queryByRole('columnheader', { name: 'Last Seen' })).toBeNull()
    expect(cell('ada', 'Last Passive')).toContain('2m ago')
    expect(cell('ben', 'Last Passive')).toContain('5d ago')
    expect(sortParam()).toEqual({ column: 'lastPassive', dir: 'desc' })
  })

  it('lists by the later of both', async () => {
    open()
    await listed('ada')
    await choose('Active', 'All')

    expect(argOf(1).sort).toBe(ProfileListSort.LAST_EVENT)
    await waitFor(() => expect(choice('All')).toBeTruthy())
    expect(cell('ada', 'Last Event')).toContain('2m ago')
    expect(cell('ben', 'Last Event')).toContain('1m ago')
    expect(cell('cat', 'Last Event')).toContain('7d ago')
    expect(sortParam()).toEqual({ column: 'lastEvent', dir: 'desc' })
  })

  // Or a push sent a minute ago would show somebody as online.
  it('lets the dot say whether they are there, whatever the list goes by', async () => {
    open(at('lastEvent'))
    await listed('ada')
    expect(within(row('ada')).getByTitle('Offline')).toBeTruthy()
    expect(within(row('ben')).getByTitle('Online now')).toBeTruthy()
    expect(within(row('cat')).getByTitle('Never seen')).toBeTruthy()
  })

  it('has a chip of its own, so no second one for the sort', async () => {
    open(at('lastPassive'))
    await listed('ada')
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
  })

  it('keeps the choice when the order is turned around, and when it is turned back', async () => {
    open(at('lastPassive'))
    await listed('ada')

    fireEvent.click(screen.getByRole('button', { name: 'Last Passive' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1)).toMatchObject({
      sort: ProfileListSort.LAST_PASSIVE_EVENT,
      sortDirection: ProfileListSortDirection.ASCENDING,
    })
    const remove = await screen.findByRole('button', { name: 'Remove sort' })
    expect(within(remove.parentElement as HTMLElement).getByText('Last passive')).toBeTruthy()
    expect(choice('Passive')).toBeTruthy()

    await choose('Passive', 'All')
    expect(argOf(2)).toMatchObject({
      sort: ProfileListSort.LAST_EVENT,
      sortDirection: ProfileListSortDirection.ASCENDING,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Remove sort' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4))
    expect(argOf(3)).toMatchObject({
      sort: ProfileListSort.LAST_EVENT,
      sortDirection: ProfileListSortDirection.DESCENDING,
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull())
  })

  it('is only there while the list goes by when they were last seen', async () => {
    open(at('lastPassive'))
    await listed('ada')
    fireEvent.click(screen.getByRole('button', { name: 'Views' }))
    await waitFor(() => expect(header('Views').getAttribute('aria-sort')).toBe('descending'))
    noChoice()
    expect(cell('ada', 'Last Seen')).toContain('3d ago')

    fireEvent.click(screen.getByRole('button', { name: 'Last Seen' }))
    await waitFor(() => expect(choice('Active')).toBeTruthy())
  })

  it('goes back to who did an event most, in a list about one', async () => {
    const event = encodeURIComponent(JSON.stringify([{ kind: 'purchase', filters: [] }]))
    const eventSummary = create(ProfileEventSummarySchema, { count: 2n })
    list.mockImplementation(() => answer({ people: [{ ...ADA, eventSummary }] }))
    open(`${at('lastPassive')}&ef=${event}`)
    await listed('ada')
    expect(choice('Passive')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove sort' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1).sort).toBe(ProfileListSort.EVENT)
  })

  it('counts as a use of its own, not as a sort', async () => {
    open()
    await listed('ada')
    await choose('Active', 'Passive')
    expect(vi.mocked(trackFeature).mock.calls).toEqual([
      [{ featureId: 'profiles.seen_by', featureName: 'Choose last seen in profiles' }],
    ])
  })
})

describe('a project without passive events', () => {
  it('has no such choice', async () => {
    list.mockImplementation(() => answer({ passive: false }))
    open()
    await listed('ada')
    noChoice()
    expect(header('Last Seen')).toBeTruthy()
  })

  // So does a server from before the choice: it drops a sort it doesn't know, and lists in an order of its own.
  it.each([
    ['desc', ProfileListSortDirection.DESCENDING],
    ['asc', ProfileListSortDirection.ASCENDING],
  ])('goes by last seen when a link asks for another, %s', async (dir, sortDirection) => {
    const warned = vi.spyOn(toast, 'warning')
    list.mockImplementationOnce(() => answer({ people: [CAT], passive: false }))
    let release = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    list.mockImplementationOnce(() =>
      (async function* () {
        await gate
        yield* answer({ people: [BEN], passive: false })
      })(),
    )
    open(at('lastPassive', dir))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(argOf(1)).toMatchObject({ sort: ProfileListSort.LAST_SEEN, sortDirection, pageToken: '' })
    expect(screen.queryAllByText('cat')).toHaveLength(0)

    release()
    await listed('ben')
    noChoice()
    expect(header('Last Seen')).toBeTruthy()
    expect(sortParam()).toEqual(dir === 'desc' ? null : { column: 'lastSeen', dir })
    expect(warned).not.toHaveBeenCalled()
  })
})

// Only an answer tells whether a project has passive events, and a chip that came with it would move those after it.
describe('before the answer', () => {
  const never = () =>
    list.mockImplementation(() =>
      (async function* () {
        await new Promise(() => {})
      })(),
    )

  it('is there when the last visit found it, in this project alone', async () => {
    const first = open()
    await listed('ada')
    first.unmount()

    never()
    const again = open()
    expect(choice('Active')).toBeTruthy()
    again.unmount()

    project.id = 'p2'
    open()
    noChoice()
  })

  it('is there when the address asks for it', () => {
    never()
    open(at('lastPassive'))
    expect(choice('Passive')).toBeTruthy()
    expect(header('Last Passive')).toBeTruthy()
  })

  it('is gone once a later answer says there are none', async () => {
    const first = open()
    await listed('ada')
    first.unmount()

    list.mockImplementation(() => answer({ passive: false }))
    const second = open()
    await listed('ada')
    noChoice()
    second.unmount()

    never()
    open()
    noChoice()
  })
})

describe('what an answer says of it', () => {
  // A stream that ends without a message says nothing: nobody matched the filters.
  it('stays as it was when nobody is listed', async () => {
    const first = open()
    await listed('ada')
    first.unmount()

    list.mockImplementation(silence)
    open(at('lastPassive'))
    await waitFor(() => expect(screen.queryByText('ada')).toBeNull())
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(choice('Passive')).toBeTruthy()
    expect(argOf(1).sort).toBe(ProfileListSort.LAST_PASSIVE_EVENT)
  })

  // Only the first page says it.
  it('stays as it was after more are loaded', async () => {
    list.mockImplementationOnce(() => answer({ people: [ADA], nextPageToken: 'T1' }))
    open(at('lastPassive'))
    await listed('ada')
    list.mockImplementationOnce(() => answer({ people: [BEN], passive: false }))
    fireEvent.click(screen.getByText('Load more profiles'))
    await listed('ben')
    expect(choice('Passive')).toBeTruthy()
    expect(list).toHaveBeenCalledTimes(2)
  })
})
