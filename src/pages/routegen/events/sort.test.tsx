import { create, type JsonObject } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type ActivityEvent,
  ActivityEventSchema,
  EventExplorerSort,
  EventExplorerSortDirection,
  type GetEventExplorerResponse,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { includeBotsAtom } from '@/data/bots.atoms'

const { getEventExplorer, getFilterSchema } = vi.hoisted(() => ({
  getEventExplorer: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getEventExplorer }),
    insightsRPCAtom: atom({ getFilterSchema }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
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

const EventExplorer = (await import('./index.page')).default

const request = (call: number) => getEventExplorer.mock.calls[call][0]
const refreshButton = () => screen.getByLabelText('Refresh events') as HTMLButtonElement
const settle = () => waitFor(() => expect(refreshButton().disabled).toBe(false))

const eventOf = (id: string, autoProperties: JsonObject = {}) =>
  create(ActivityEventSchema, { eventId: id, kind: 'page_view', distinctId: `u-${id}`, autoProperties })
const respond = (events: ActivityEvent[], nextPageToken = '') =>
  create(GetEventExplorerResponseSchema, { events, nextPageToken })
const many = (n: number) => Array.from({ length: n }, (_, i) => eventOf(`e${i}`))
const openWith = (sort: object) =>
  window.history.replaceState(null, '', `/events?${new URLSearchParams({ es: JSON.stringify(sort) })}`)
const esParam = () => new URLSearchParams(window.location.search).get('es')
const count = (n: number) => screen.findByText(n === 1 ? '1 event' : `${n} events`)
const loadMore = () => fireEvent.click(screen.getByRole('button', { name: 'Load more events' }))
const END_LINE = 'Sorted lists stop at 200 events. Narrow the filters or the time range to see the rest.'

const header = (name: string) => screen.getByRole('columnheader', { name })
// Inside the header: the event filter bar has a button named Event too.
const headerButton = (name: string) => within(header(name)).getByRole('button')
// The chip's direction button is named by what it shows, then what a click changes it to.
const chipDirection = (phrase: string) => screen.getByRole('button', { name: new RegExp(`^${phrase},`) })
const removeSort = () => screen.getByRole('button', { name: 'Remove sort' })
const requests = (n: number) => waitFor(() => expect(getEventExplorer).toHaveBeenCalledTimes(n))
const SORT_EVENT = { featureId: 'events.sort', featureName: 'Sort events' }
// A System option's name ends in its count, so a property is matched as the name's first word.
const option = (property: string) =>
  screen.findByRole('option', { name: new RegExp(`^${property.replace(/[$]/g, '\\$&')}(\\s|$)`) })
const sortFromFilter = async (property: string, sortOption: string) => {
  fireEvent.click(screen.getByText('Filter'))
  fireEvent.click(await option(property))
  fireEvent.click(screen.getByRole('button', { name: sortOption }))
}

const COUNTRY_ASCENDING = {
  sort: EventExplorerSort.PROPERTY,
  sortDirection: EventExplorerSortDirection.ASCENDING,
  sortProperty: { property: '$country', source: PropertySource.AUTO },
}

beforeEach(() => {
  vi.restoreAllMocks()
  getEventExplorer.mockReset().mockResolvedValue(create(GetEventExplorerResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  window.history.replaceState(null, '', '/events')
  // The atom is module state seeded once at import, so a flip in one test is still set in the next.
  getDefaultStore().set(includeBotsAtom, false)
})

describe('events sort', () => {
  // The default request must be the one the list always sent, field for field: an older server ignores
  // fields it doesn't know, so only a request without them can't come back in an order the page doesn't show.
  it('asks for newest first with no sort fields', async () => {
    render(<EventExplorer />)
    await settle()

    expect(request(0)).not.toHaveProperty('sort')
    expect(request(0)).not.toHaveProperty('sortDirection')
    expect(request(0)).not.toHaveProperty('sortProperty')
    expect(request(0).pageSize).toBe(100)
    expect(esParam()).toBeNull()
  })

  it('restores an oldest-first link and pages on under it', async () => {
    openWith({ column: 'time', dir: 'asc' })
    getEventExplorer.mockResolvedValueOnce(respond(many(100), 't1'))
    render(<EventExplorer />)
    await settle()
    expect(request(0)).toMatchObject({
      sort: EventExplorerSort.TIME,
      sortDirection: EventExplorerSortDirection.ASCENDING,
      pageSize: 100,
      pageToken: '',
    })

    loadMore()
    await waitFor(() => expect(getEventExplorer).toHaveBeenCalledTimes(2))
    expect(request(1)).toMatchObject({
      pageToken: 't1',
      sort: EventExplorerSort.TIME,
      sortDirection: EventExplorerSortDirection.ASCENDING,
    })
  })

  it("loads a sorted list's top 200 at once and pages it here", async () => {
    openWith({ property: '$country', dir: 'asc' })
    getEventExplorer.mockResolvedValueOnce(respond(many(150)))
    render(<EventExplorer />)
    await settle()
    expect(request(0)).toMatchObject({ ...COUNTRY_ASCENDING, pageSize: 200, pageToken: '' })

    await count(100)
    loadMore()
    await count(150)
    expect(screen.queryByRole('button', { name: 'Load more events' })).toBeNull()
    expect(screen.queryByText(END_LINE)).toBeNull()
    expect(getEventExplorer).toHaveBeenCalledTimes(1)
  })

  it('says a sorted list stops at 200 events', async () => {
    openWith({ property: '$country', dir: 'asc' })
    getEventExplorer.mockResolvedValueOnce(respond(many(200)))
    render(<EventExplorer />)
    await settle()

    await count(100)
    loadMore()
    await count(200)
    expect(screen.getByText(END_LINE)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Load more events' })).toBeNull()
  })

  it('starts the paging over on a refresh', async () => {
    openWith({ property: '$country', dir: 'asc' })
    getEventExplorer.mockResolvedValueOnce(respond(many(150))).mockResolvedValueOnce(respond(many(150)))
    render(<EventExplorer />)
    await settle()
    await count(100)
    loadMore()
    await count(150)

    fireEvent.click(refreshButton())
    await waitFor(() => expect(getEventExplorer).toHaveBeenCalledTimes(2))
    expect(request(1)).toMatchObject({ ...COUNTRY_ASCENDING, pageSize: 200, pageToken: '' })
    await count(100)
  })

  // Only bot-tagged rows carry $bot_reason, so sorting by it with bots hidden would list nothing. The forcing
  // is per request: the member's own choice stays as it was.
  it('includes bots for a sort on a bot-only property', async () => {
    openWith({ property: '$bot_reason', dir: 'asc' })
    render(<EventExplorer />)
    await settle()

    expect(request(0).includeBots).toBe(true)
    expect(getDefaultStore().get(includeBotsAtom)).toBe(false)
  })

  // A link whose sort this page can't use loads the default and says so, like a broken filter.
  it('says so when the link carries a sort it cannot use', async () => {
    const warning = vi.spyOn(toast, 'warning')
    openWith({ property: '$screenWidth', dir: 'asc' })
    render(<EventExplorer />)
    await settle()

    expect(request(0)).not.toHaveProperty('sort')
    expect(warning).toHaveBeenCalledWith('Could not restore sort from URL', { id: 'filter-parse-warning' })
    expect(esParam()).toBeNull()
  })

  // The schema only words the sort. A list that waited on it, or asked again when it came, would load twice.
  it('asks once while the schema arrives for a restored property sort', async () => {
    let arrive: (schema: GetFilterSchemaResponse) => void = () => {}
    getFilterSchema.mockReturnValueOnce(new Promise<GetFilterSchemaResponse>(resolve => (arrive = resolve)))
    openWith({ property: '$country', dir: 'asc' })
    render(<EventExplorer />)
    await waitFor(() => expect(getEventExplorer).toHaveBeenCalledTimes(1))

    arrive(
      create(GetFilterSchemaResponseSchema, {
        autoPropertyKeys: [{ name: '$country', valueType: PropertyValueType.STRING }],
      }),
    )
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(getEventExplorer).toHaveBeenCalledTimes(1)
  })
})

describe('sorting from the page', () => {
  beforeEach(() => {
    vi.mocked(trackFeature).mockClear()
    // The table, and with it every header, renders only with events to show.
    getEventExplorer.mockResolvedValue(respond([eventOf('e1')]))
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, {
        autoPropertyKeys: [
          { name: '$country', valueType: PropertyValueType.STRING },
          { name: '$screenWidth', valueType: PropertyValueType.INTEGER },
        ],
        customPropertyKeys: [{ name: 'amount', valueType: PropertyValueType.FLOAT }],
      }),
    )
  })

  it('flips the list to oldest first from the Time header', async () => {
    render(<EventExplorer />)
    await settle()
    expect(header('Time').getAttribute('aria-sort')).toBe('descending')
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()

    fireEvent.click(headerButton('Time'))
    await requests(2)
    expect(request(1)).toMatchObject({
      sort: EventExplorerSort.TIME,
      sortDirection: EventExplorerSortDirection.ASCENDING,
      pageSize: 100,
    })
    expect(header('Time').getAttribute('aria-sort')).toBe('ascending')
    expect(chipDirection('Oldest first')).toBeTruthy()
    await waitFor(() => expect(esParam()).toBe('{"column":"time","dir":"asc"}'))
    expect(trackFeature).toHaveBeenCalledOnce()
    expect(trackFeature).toHaveBeenCalledWith(SORT_EVENT)
  })

  it('sorts by event name from its header and flips it', async () => {
    render(<EventExplorer />)
    await settle()

    fireEvent.click(headerButton('Event'))
    await requests(2)
    expect(request(1)).toMatchObject({
      sort: EventExplorerSort.KIND,
      sortDirection: EventExplorerSortDirection.ASCENDING,
      pageSize: 200,
    })
    expect(header('Event').getAttribute('aria-sort')).toBe('ascending')
    expect(header('Time').hasAttribute('aria-sort')).toBe(false)

    fireEvent.click(headerButton('Event'))
    await requests(3)
    expect(request(2)).toMatchObject({
      sort: EventExplorerSort.KIND,
      sortDirection: EventExplorerSortDirection.DESCENDING,
    })
  })

  it('shows a sort as a chip that flips and removes it', async () => {
    render(<EventExplorer />)
    await settle()
    fireEvent.click(headerButton('Event'))
    await requests(2)

    fireEvent.click(chipDirection('A to Z'))
    await requests(3)
    expect(request(2)).toMatchObject({
      sort: EventExplorerSort.KIND,
      sortDirection: EventExplorerSortDirection.DESCENDING,
    })
    expect(chipDirection('Z to A')).toBeTruthy()

    fireEvent.click(removeSort())
    await requests(4)
    expect(request(3)).not.toHaveProperty('sort')
    expect(request(3).pageSize).toBe(100)
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
    await waitFor(() => expect(esParam()).toBeNull())
  })

  it('sorts by a System property from + Filter', async () => {
    render(<EventExplorer />)
    await settle()

    await sortFromFilter('$country', 'Sort A to Z')
    await requests(2)
    expect(request(1)).toMatchObject({ ...COUNTRY_ASCENDING, pageSize: 200 })
    expect(removeSort().parentElement?.textContent).toContain('$country')
    expect(trackFeature).toHaveBeenCalledOnce()
  })

  // A custom property, and a System one the server keeps in a map, have no column to sort by.
  it.each(['amount', '$screenWidth'])('offers no sort for %s', async property => {
    render(<EventExplorer />)
    await settle()

    fireEvent.click(screen.getByText('Filter'))
    fireEvent.click(await option(property))
    // The operator step has drawn, so a sort missing now is missing, not still to come.
    await screen.findByText('is set')
    expect(screen.queryAllByRole('button', { name: /^Sort / })).toHaveLength(0)
  })

  // Location and Platform each show several fields, so each sorts only while one of its own is the sort.
  it.each([
    ['$region', 'Location', 'Platform'],
    ['$os', 'Platform', 'Location'],
  ])('marks %s on %s and flips it there', async (property, marked, other) => {
    openWith({ property, dir: 'asc' })
    render(<EventExplorer />)
    await settle()
    expect(header(marked).getAttribute('aria-sort')).toBe('ascending')
    expect(header(other).hasAttribute('aria-sort')).toBe(false)
    expect(within(header(other)).queryByRole('button')).toBeNull()

    fireEvent.click(headerButton(marked))
    await requests(2)
    expect(request(1)).toMatchObject({
      sort: EventExplorerSort.PROPERTY,
      sortDirection: EventExplorerSortDirection.DESCENDING,
      sortProperty: { property, source: PropertySource.AUTO },
    })
  })

  it('changes nothing when the current sort is picked again', async () => {
    openWith({ property: '$country', dir: 'asc' })
    render(<EventExplorer />)
    await settle()

    await sortFromFilter('$country', 'Sort A to Z')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(getEventExplorer).toHaveBeenCalledTimes(1)
    expect(trackFeature).not.toHaveBeenCalled()
  })

  // A Load more asked under the old sort would append its page to the new list.
  it('drops a Load more that lands after the sort changed', async () => {
    let land: (response: GetEventExplorerResponse) => void = () => {}
    getEventExplorer
      .mockResolvedValueOnce(respond(many(100), 't1'))
      .mockReturnValueOnce(new Promise<GetEventExplorerResponse>(resolve => (land = resolve)))
      .mockResolvedValueOnce(respond([eventOf('fresh')]))
    render(<EventExplorer />)
    await settle()

    loadMore()
    await requests(2)
    fireEvent.click(headerButton('Event'))
    await requests(3)
    await count(1)

    land(respond(many(100)))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.getByText('1 event')).toBeTruthy()
  })
})

describe("the sorted field's column", () => {
  const fifthCells = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getAllByRole('cell')[4]?.textContent)

  it('shows a field no column shows in a column of its own, which flips and leaves with the sort', async () => {
    openWith({ property: '$utmSource', dir: 'asc' })
    getEventExplorer.mockResolvedValue(respond([eventOf('a', { $utmSource: 'google' }), eventOf('b')]))
    render(<EventExplorer />)
    await settle()

    expect(screen.getAllByRole('columnheader')[4]).toBe(header('$utmSource'))
    expect(header('$utmSource').getAttribute('aria-sort')).toBe('ascending')
    expect(fifthCells()).toEqual(['google', '–'])

    fireEvent.click(headerButton('$utmSource'))
    await requests(2)
    expect(request(1)).toMatchObject({
      sort: EventExplorerSort.PROPERTY,
      sortDirection: EventExplorerSortDirection.DESCENDING,
      sortProperty: { property: '$utmSource', source: PropertySource.AUTO },
    })

    fireEvent.click(removeSort())
    await requests(3)
    expect(screen.queryByRole('columnheader', { name: '$utmSource' })).toBeNull()
  })

  it('adds no column for a field Location or Platform shows', async () => {
    openWith({ property: '$region', dir: 'asc' })
    getEventExplorer.mockResolvedValue(respond([eventOf('a', { $region: 'Bavaria' })]))
    render(<EventExplorer />)
    await settle()

    expect(screen.getAllByRole('columnheader')).toHaveLength(7)
  })

  it('spans the added column in an expanded row', async () => {
    openWith({ property: '$utmSource', dir: 'asc' })
    getEventExplorer.mockResolvedValue(respond([eventOf('a', { $utmSource: 'google' })]))
    const { container } = render(<EventExplorer />)
    await settle()

    fireEvent.click(screen.getAllByRole('row')[1])
    expect(container.querySelector('td[colspan]')?.getAttribute('colspan')).toBe('8')
  })
})

describe('the 14-day cap', () => {
  const REASON = 'Needs a time range of at most 14 days'
  const pickRange = (preset: string) => {
    fireEvent.click(screen.getByText('time'))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${preset}`) }))
  }
  // Within 14 days, sorted by $url: the request it sends is the third, after the first load and the range's.
  const sortByUrlOverAWeek = async () => {
    render(<EventExplorer />)
    await settle()
    pickRange('Last 7 days')
    await requests(2)
    await sortFromFilter('$url', 'Sort A to Z')
    await requests(3)
    expect(request(2)).toMatchObject({
      sort: EventExplorerSort.PROPERTY,
      sortProperty: { property: '$url', source: PropertySource.AUTO },
    })
    expect(request(2).timeRange).toBeDefined()
  }

  beforeEach(() => {
    getEventExplorer.mockResolvedValue(respond([eventOf('e1')]))
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, {
        autoPropertyKeys: [{ name: '$url', valueType: PropertyValueType.STRING }],
      }),
    )
  })

  it('greys out a text property over the default range', async () => {
    render(<EventExplorer />)
    await settle()

    fireEvent.click(screen.getByText('Filter'))
    fireEvent.click(await option('$url'))
    const sorts = screen.getAllByRole('button', { name: /^Sort / })
    expect(sorts.map(button => button.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    expect(screen.getByText(REASON)).toBeTruthy()
  })

  it('sorts by a text property within 14 days, and drops back to newest first when the range widens', async () => {
    await sortByUrlOverAWeek()

    pickRange('Last 30 days')
    await requests(4)
    expect(request(3)).not.toHaveProperty('sort')
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
    expect(esParam()).toBeNull()
  })

  // Last 14 days starts at a local midnight, so late in the day it runs nearly 15 days. The cap is sized to hold it.
  it('sorts Last 14 days by a text property late in the day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 14, 23, 59))
      render(<EventExplorer />)
      await settle()
      pickRange('Last 14 days')
      await requests(2)
      await sortFromFilter('$url', 'Sort A to Z')
      await requests(3)
      expect(request(2)).toMatchObject({ sort: EventExplorerSort.PROPERTY })
    } finally {
      vi.useRealTimers()
    }
  })

  // A preset resolves again at every request, so This month outgrows the cap at 01:00 on the 16th, 361 hours in,
  // with the page open. The sort drops back to newest first, as it does when a range is picked, instead of asking
  // for what the server refuses on every request after. The clock is set in local time, as the preset reads it.
  it('drops back to newest first when this month outgrows the cap', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 16, 0, 59))
      render(<EventExplorer />)
      await settle()
      pickRange('This month')
      await requests(2)
      await sortFromFilter('$url', 'Sort A to Z')
      await requests(3)
      expect(request(2)).toMatchObject({ sort: EventExplorerSort.PROPERTY })

      vi.setSystemTime(new Date(2026, 11, 16, 1, 1))
      fireEvent.click(refreshButton())
      await requests(4)
      expect(request(3)).not.toHaveProperty('sort')
      expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('greys a text property once this month has outgrown the cap', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 16, 0, 59))
      render(<EventExplorer />)
      await settle()
      pickRange('This month')
      await requests(2)

      vi.setSystemTime(new Date(2026, 11, 16, 1, 1))
      fireEvent.click(screen.getByText('Filter'))
      fireEvent.click(await option('$url'))
      const sorts = screen.getAllByRole('button', { name: /^Sort / })
      expect(sorts.map(button => button.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops back to newest first when the range is cleared', async () => {
    await sortByUrlOverAWeek()

    pickRange('All time')
    await requests(4)
    expect(request(3)).not.toHaveProperty('sort')
    expect(request(3).timeRange).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Remove sort' })).toBeNull()
  })
})
