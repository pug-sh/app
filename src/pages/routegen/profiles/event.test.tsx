import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { CheckCompatibilityResponseSchema } from '@/api/genproto/public/protocol/v1/protocol_pb'
import {
  type Profile,
  ProfileListEventAggregation,
  ProfileListSort,
  ProfileListSortDirection,
  ProfileSchema,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { toProtoTimeRange } from '@/lib/timestamp'
import { refusedBecause } from '@/test/rpc-errors'

const { list, getFilterSchema, checkCompatibility } = vi.hoisted(() => ({
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  checkCompatibility: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    profilesRPCAtom: atom({ list }),
    insightsRPCAtom: atom({ getFilterSchema }),
    protocolRPCAtom: atom({ checkCompatibility }),
  }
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

const NOW = new Date(2026, 2, 18, 10, 20, 30)
const WEEK = { from: new Date(2026, 2, 1), to: new Date(2026, 2, 8) }
const DATES = { tf: WEEK.from.getTime(), tt: WEEK.to.getTime() }
const PURCHASE = { ef: [{ kind: 'purchase', filters: [] }] }
const SUM = 4
const UNSUPPORTED = "This server can't list people by an event yet"
const FAILED = 'Failed to load profiles'
const TOO_MANY = 'These dates hold too many events to list. Pick a shorter time range.'

const anybody = (id: string) => create(ProfileSchema, { id })
// Someone who did the event so often, and what a measure makes of it.
const did = (id: string, count: number, value?: number) =>
  create(ProfileSchema, { id, eventSummary: { count: BigInt(count), value } })

const answer = (profiles: Profile[], nextPageToken = '') =>
  list.mockImplementationOnce(async function* () {
    yield { profiles, nextPageToken }
  })
const refuse = (error: Error) =>
  list.mockImplementationOnce(async function* () {
    yield await Promise.reject(error)
  })
// An answer that lands once the test lets it.
const hold = () => {
  let land = (_: Profile[]) => {}
  const later = new Promise<Profile[]>(resolve => {
    land = resolve
  })
  list.mockImplementationOnce(async function* () {
    yield { profiles: await later, nextPageToken: '' }
  })
  return (...profiles: Profile[]) => act(async () => land(profiles))
}

const visit = async (address: Record<string, unknown> = {}, store = createStore()) => {
  const params = Object.entries(address).map(([key, value]) => [key, JSON.stringify(value)])
  window.history.replaceState(null, '', `/profiles?${new URLSearchParams(params)}`)
  return show(store)
}
const show = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(
      <Provider store={store}>
        <Profiles />
      </Provider>,
    ).unmount
  })
  return { store, unmount }
}

const asked = () => list.mock.lastCall?.[0]
const inAddress = (key: string) => new URLSearchParams(window.location.search).get(key)
const press = (target: HTMLElement) => act(async () => void fireEvent.click(target))
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const heads = () => screen.getAllByRole('columnheader')
const cells = (column: number) =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map(row => within(row).getAllByRole('cell')[column].textContent)
// The event's chip in the box: its name, which opens the list of events, and its ×.
const eventChip = () => within(screen.getByText('event').parentElement as HTMLElement).getAllByRole('button')
const pickEvent = async (from: HTMLElement, name: string) => {
  await press(from)
  await press(await screen.findByRole('option', { name: new RegExp(`^${name}`) }))
}
const pickWeek = async () => {
  await press(button(/^time/))
  await press(await screen.findByText('Last 7 days'))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(trackFeature).mockClear()
  list.mockReset()
  checkCompatibility.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'purchase' }, { name: 'signup' }, { name: 'crawler_request' }],
    }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a link to the people who did an event', () => {
  it('lists who did it in its dates, those who did it most first', async () => {
    answer([did('ana', 14), did('bo', 3)])
    await visit({ ...PURCHASE, ...DATES })

    expect(asked()).toMatchObject({
      sort: ProfileListSort.EVENT,
      sortDirection: ProfileListSortDirection.DESCENDING,
      pageSize: 100,
      pageToken: '',
      eventCondition: { event: { kind: 'purchase', filters: [] }, timeRange: toProtoTimeRange(WEEK) },
    })
    expect(asked().eventCondition.measure).toBeUndefined()
    // Beside the name, or it falls off a narrow screen.
    expect(heads()[1].textContent).toContain('purchase')
    expect(heads()[1].getAttribute('aria-sort')).toBe('descending')
    expect(cells(1)).toEqual(['14', '3'])
    // The order is the list's own, as last seen is without an event, so nothing offers to remove it.
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
    expect(inAddress('sort')).toBeNull()
  })

  it('shows a measure over what each person sent, and a dash where they sent no number', async () => {
    answer([did('ana', 3, 1284.5), did('bo', 1, 972), did('cy', 2)])
    await visit({ ef: [{ kind: 'purchase', filters: [], aggregation: SUM, aggregationProperty: 'amount' }] })

    expect(asked().eventCondition.measure).toEqual({ aggregation: ProfileListEventAggregation.SUM, property: 'amount' })
    expect(heads()[1].textContent).toContain('Sum of amount')
    expect(cells(1)).toEqual(['1,284.50', '972.00', '–'])
  })

  // The next event may not have that property, and the page has no control for the measure.
  it('counts how often once another event takes the place of a measured one', async () => {
    answer([did('ana', 3, 1284.5)])
    await visit({ ef: [{ kind: 'purchase', filters: [], aggregation: SUM, aggregationProperty: 'amount' }] })
    answer([did('bo', 2)])
    await pickEvent(eventChip()[0], 'signup')

    expect(asked().eventCondition).toMatchObject({ event: { kind: 'signup' }, measure: undefined })
    expect(heads()[1].textContent).toContain('signup')
    expect(cells(1)).toEqual(['2'])
  })

  it('can ask about any event', async () => {
    answer([did('ana', 14)])
    await visit({ ef: [{ kind: '', filters: [] }] })

    expect(asked().eventCondition.event.kind).toBe('')
    expect(eventChip()[0].textContent).toBe('Any event')
    expect(heads()[1].textContent).toContain('Any event')
  })

  // Events and Insights can name several in an address, and this page has one box.
  it('asks for the first event of several, and says so in the address', async () => {
    answer([did('ana', 14)])
    await visit({ ef: [...PURCHASE.ef, { kind: 'signup', filters: [] }] })

    expect(asked().eventCondition.event.kind).toBe('purchase')
    expect(inAddress('ef')).not.toContain('signup')
  })

  // Only bots have these, so without them such a list is always empty.
  it("reads bots in for a filter on what only they have, and doesn't keep that for the next list", async () => {
    const crawler = { kind: 'single', property: '$bot_reason', source: 1, operator: 1, value: 'GPTBot' }
    answer([])
    await visit({ ef: [{ kind: 'page_view', filters: [crawler] }] })
    expect(asked().includeBots).toBe(true)

    answer([anybody('ana')])
    await press(eventChip()[1])
    expect(asked().includeBots).toBe(false)
  })

  it('opens the plain list when it sorts by an event it lost', async () => {
    const warning = vi.spyOn(toast, 'warning')
    answer([anybody('ana')])
    await visit({ sort: { column: 'event', dir: 'asc' } })

    expect(asked().sort).toBe(ProfileListSort.LAST_SEEN)
    expect(asked().eventCondition).toBeUndefined()
    expect(warning).toHaveBeenCalledWith('Could not restore sort from URL', expect.anything())
  })
})

describe('+ Event', () => {
  it('asks for an event over the last 30 days, sorted by it, until the event is removed', async () => {
    answer([anybody('ana')])
    await visit({ sort: { column: 'views', dir: 'asc' } })
    answer([did('bo', 2)])
    await pickEvent(button('Event'), 'purchase')

    expect(asked()).toMatchObject({
      sort: ProfileListSort.EVENT,
      sortDirection: ProfileListSortDirection.DESCENDING,
      eventCondition: {
        event: { kind: 'purchase' },
        timeRange: toProtoTimeRange({ from: new Date(2026, 1, 16), to: NOW }),
      },
    })
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
      featureId: 'profiles.add_event',
      featureName: 'Add event to profiles',
    })
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
    expect(inAddress('ef')).toContain('purchase')
    // They move with the clock, so they stay out of the address.
    expect(inAddress('tf')).toBeNull()

    answer([anybody('ana')])
    await press(eventChip()[1])
    expect(asked().eventCondition).toBeUndefined()
    expect(asked().sort).toBe(ProfileListSort.LAST_SEEN)
    expect(asked().sortDirection).toBe(ProfileListSortDirection.DESCENDING)
    expect(heads()[1].textContent).toBe('Country')
    expect(inAddress('ef')).toBeNull()
    expect(button('Event')).toBeTruthy()
  })

  // Crawlers are never people, so the list would always be empty.
  it("doesn't offer the requests of crawlers", async () => {
    answer([])
    await visit()
    await press(button('Event'))
    expect(await screen.findByRole('option', { name: /^purchase/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /^crawler_request/ })).toBeNull()
  })
})

describe("an event's dates", () => {
  // The server ties a page token to the exact dates.
  it('are the same for every page, and new for a refresh', async () => {
    answer([did('ana', 14)], 'T1')
    await visit(PURCHASE)
    const first = asked().eventCondition.timeRange
    expect(first).toEqual(toProtoTimeRange({ from: new Date(2026, 1, 16), to: NOW }))

    const later = new Date(NOW.getTime() + 600_000)
    vi.setSystemTime(later)
    answer([did('bo', 3)], 'T2')
    await press(button('Load more profiles'))
    expect(asked().pageToken).toBe('T1')
    expect(asked().eventCondition.timeRange).toEqual(first)

    answer([did('ana', 15)])
    await press(button('Refresh profiles'))
    expect(asked().pageToken).toBe('')
    expect(asked().eventCondition.timeRange).toEqual(toProtoTimeRange({ from: new Date(2026, 1, 16), to: later }))
  })

  describe('picked by their name', () => {
    const week = (now: Date) =>
      toProtoTimeRange(TIME_RANGE_PRESETS.find(({ label }) => label === 'Last 7 days')!.resolve(now))
    const nextDay = new Date(NOW.getTime() + 86_400_000)
    beforeEach(async () => {
      answer([did('ana', 14)])
      const { unmount } = await visit(PURCHASE)
      answer([did('ana', 5)])
      await pickWeek()
      expect(asked().eventCondition.timeRange).toEqual(week(NOW))
      unmount()
      vi.setSystemTime(nextDay)
      answer([did('ana', 5)])
    })

    it('stay that through a reload', async () => {
      await show()
      expect(asked().eventCondition.timeRange).toEqual(week(nextDay))
    })

    it('are the same days in a link', async () => {
      window.history.pushState(null, '', window.location.href)
      await show()
      const { from, to } = asked().eventCondition.timeRange
      expect(from).toEqual(week(NOW)?.from)
      // The address holds the start of the minute they were picked in.
      expect(NOW.getTime() / 1000 - Number(to.seconds)).toBeLessThan(60)
    })
  })

  it('move on when the page opens as it was left, under the rows it had', async () => {
    answer([did('ana', 14)])
    const { store, unmount } = await visit(PURCHASE)
    answer([did('ana', 5)])
    await pickWeek()
    unmount()

    const later = new Date(NOW.getTime() + 86_400_000)
    vi.setSystemTime(later)
    const land = hold()
    await show(store)
    expect(cells(1)).toEqual(['5'])
    const week = TIME_RANGE_PRESETS.find(({ label }) => label === 'Last 7 days')!.resolve(later)
    expect(asked().eventCondition.timeRange).toEqual(toProtoTimeRange(week))

    await land(did('ana', 6))
    expect(cells(1)).toEqual(['6'])
  })
})

describe("the event's number", () => {
  it('turns its order round from its head, and the event takes that order along when it goes', async () => {
    answer([did('ana', 14), did('bo', 3)])
    await visit({ ...PURCHASE, ...DATES })
    answer([did('bo', 3), did('ana', 14)])
    await press(within(heads()[1]).getByRole('button'))
    expect(asked()).toMatchObject({ sort: ProfileListSort.EVENT, sortDirection: ProfileListSortDirection.ASCENDING })
    const chip = button('Remove sort').parentElement as HTMLElement
    expect(within(chip).getByText('purchase')).toBeTruthy()

    answer([anybody('ana')])
    await press(eventChip()[1])
    expect(asked()).toMatchObject({
      sort: ProfileListSort.LAST_SEEN,
      sortDirection: ProfileListSortDirection.DESCENDING,
    })
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
    expect(inAddress('tf')).toBeNull()
  })

  it('never stands under the name of the next event', async () => {
    answer([did('ana', 14)])
    await visit(PURCHASE)
    const land = hold()
    await pickEvent(eventChip()[0], 'signup')
    expect(heads()[1].textContent).toContain('signup')
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)
    expect(cells(1)).toEqual([''])

    await land(did('ana', 1), did('bo', 1))
    expect(cells(1)).toEqual(['1', '1'])
  })

  it('is on a new row from the moment it appears', async () => {
    answer([did('ana', 14)])
    await visit(PURCHASE)
    const land = hold()
    await pickEvent(eventChip()[0], 'signup')
    const drawn: ReturnType<typeof cells>[] = []
    const watcher = new MutationObserver(() => drawn.push(cells(1)))
    watcher.observe(document.body, { childList: true, subtree: true })
    await land(did('bo', 3))
    watcher.disconnect()
    expect(drawn[0]).toEqual(['3'])
  })

  it('stays while only the order changes', async () => {
    answer([did('ana', 14)])
    await visit(PURCHASE)
    const land = hold()
    await press(button('Views'))
    expect(cells(1)).toEqual(['14'])
    await land(did('bo', 3))
    expect(cells(1)).toEqual(['3'])
  })
})

describe('a list that fails to load', () => {
  beforeEach(() => void vi.spyOn(toast, 'error'))

  // They may never have done what the list is about now.
  it.each([
    ['an event is picked', {}, () => pickEvent(button('Event'), 'purchase')],
    ['another event is picked', PURCHASE, () => pickEvent(eventChip()[0], 'signup')],
    ["the event's dates change", PURCHASE, pickWeek],
    ['the event goes', PURCHASE, () => press(eventChip()[1])],
  ])('takes away the people from before when %s', async (_, address, change) => {
    answer([did('ana', 14)])
    await visit(address)
    refuse(new Error('down'))
    await change()
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(screen.queryAllByText('ana')).toEqual([])

    const land = hold()
    await press(button('Retry'))
    expect(screen.queryAllByText('ana')).toEqual([])
    await land(did('bo', 3))
    expect(screen.getAllByText('bo').length).toBeGreaterThan(0)
  })

  it.each(['Views', 'Bots hidden'])('keeps who did the event, and how often, after a click on %s', async name => {
    answer([did('ana', 14)])
    await visit(PURCHASE)
    refuse(new Error('down'))
    await press(button(name))
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(cells(1)).toEqual(['14'])
  })

  // Placeholders between the two would look like a list that still loads.
  it.each([
    ['the request fails', () => refuse(new Error('down')), FAILED],
    ['the server lists everybody', () => answer([anybody('ana')]), UNSUPPORTED],
  ])('says so the moment they go, when %s', async (_, next, message) => {
    answer([did('ana', 14)])
    await visit(PURCHASE)
    next()
    const drawn: boolean[] = []
    const watcher = new MutationObserver(() => {
      if (screen.queryAllByText('ana').length === 0) drawn.push(screen.queryByText(message) !== null)
    })
    watcher.observe(document.body, { childList: true, subtree: true })
    await pickEvent(eventChip()[0], 'signup')
    watcher.disconnect()
    expect(drawn[0]).toBe(true)
  })
})

// It ignores what it doesn't know and lists everybody, which would read as if they had all done it.
describe('a server from before lists by event', () => {
  it('shows nobody, and says why', async () => {
    answer([anybody('ana')])
    await visit(PURCHASE)
    expect(screen.getByText(UNSUPPORTED)).toBeTruthy()
    expect(screen.queryAllByText('ana')).toEqual([])
  })

  it('takes away the list from before, and keeps none for the next visit', async () => {
    answer([anybody('ana')])
    const { store, unmount } = await visit()
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)
    answer([anybody('ana')])
    await pickEvent(button('Event'), 'purchase')
    expect(screen.getByText(UNSUPPORTED)).toBeTruthy()
    expect(screen.queryAllByText('ana')).toEqual([])
    unmount()

    hold()
    await show(store)
    expect(screen.queryAllByText('ana')).toEqual([])
    expect(screen.queryByText('No profiles match these filters')).toBeNull()
  })
})

// A chart of some visits lists its people. A server from before drops the visits from the question without a word, and
// would list everybody who did the event.
describe('a list about an event in some visits', () => {
  const fromGoogle = createFilter('$referrerDomain', PropertySource.SESSION_ENTRY, FilterOperator.EQUALS, 'google.com')
  const BUYERS_FROM_GOOGLE = { ef: [{ kind: 'purchase', filters: [fromGoogle] }] }
  const serverWith = (minor: number) =>
    checkCompatibility.mockResolvedValue(
      create(CheckCompatibilityResponseSchema, { packages: [{ name: 'shared.profiles.v1', minor }] }),
    )

  it('asks for the visits', async () => {
    serverWith(14)
    answer([did('ana', 2)])
    await visit(BUYERS_FROM_GOOGLE)
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)
    expect(asked().eventCondition).toMatchObject({
      event: { kind: 'purchase', filters: [] },
      propertyFilters: toProtoFilters([fromGoogle]),
    })
  })

  it("shows nobody where the server can't tell visits apart, and says why", async () => {
    serverWith(13)
    answer([did('ana', 2)])
    await visit(BUYERS_FROM_GOOGLE)
    expect(screen.getByText("This server can't list people by their visits yet")).toBeTruthy()
    expect(screen.queryAllByText('ana')).toEqual([])
    expect(list).not.toHaveBeenCalled()
  })

  it('says so when it could not find out, and asks again on a retry', async () => {
    checkCompatibility.mockRejectedValueOnce(new Error('down'))
    await visit(BUYERS_FROM_GOOGLE)
    expect(screen.getByText(FAILED)).toBeTruthy()
    expect(list).not.toHaveBeenCalled()

    serverWith(14)
    answer([did('ana', 2)])
    await press(button('Retry'))
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)
  })

  it('asks any other list nothing more', async () => {
    answer([did('ana', 2)])
    await visit(PURCHASE)
    expect(checkCompatibility).not.toHaveBeenCalled()
  })
})

// The server's words for these also offer fewer breakdowns, which a list has none of.
it.each(['QUERY_TOO_SLOW', 'QUERY_TOO_MUCH_MEMORY'])('asks for shorter dates after %s', async reason => {
  const toasted = vi.spyOn(toast, 'error')
  refuse(refusedBecause(reason, Code.ResourceExhausted))
  await visit(PURCHASE)
  expect(screen.getByText(TOO_MANY)).toBeTruthy()
  expect(toasted).toHaveBeenCalledExactlyOnceWith(TOO_MANY)
})

describe('how many are listed', () => {
  it.each([
    ['with an event', PURCHASE],
    ['without one', {}],
  ])('is open while there are more, %s', async (_, address) => {
    answer([did('ana', 14), did('bo', 8)], 'T1')
    await visit(address)
    expect(screen.getByText('2+')).toBeTruthy()

    answer([did('cy', 1)])
    await press(button('Load more profiles'))
    expect(screen.queryByText(/\d\+$/)).toBeNull()
    expect(screen.getByText('3')).toBeTruthy()
  })
})

it('says who can be missing when nobody it can name did it', async () => {
  answer([])
  await visit(PURCHASE)
  expect(screen.getByText('No profiles match these filters')).toBeTruthy()
  expect(screen.getByText("Visitors who haven't accepted tracking don't get a profile.")).toBeTruthy()
})

// happy-dom lays nothing out, so the widths are given here: an event's column can make the table wider than the page.
it.each([
  ['a table that fits', 959, 'overflow-x-clip', true],
  ['a wider one', 1022, 'overflow-x-auto', false],
])('keeps every column in reach, and the head on screen where it can: %s', async (_, width, box, sticks) => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly tell: () => void) {}
      observe = () => this.tell()
      disconnect = () => {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(959)
  answer([did('ana', 14)])
  await visit({ ...PURCHASE, ...DATES })

  const table = screen.getByRole('table') as HTMLTableElement
  expect([...(table.parentElement?.classList ?? [])]).toContain(box)
  expect(table.tHead?.classList.contains('sticky')).toBe(sticks)
})
