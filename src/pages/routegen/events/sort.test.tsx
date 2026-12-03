import { create, type JsonObject } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { includeBotsAtom } from '@/data/bots.atoms'

const { getEventExplorer, getFilterSchema } = vi.hoisted(() => ({
  getEventExplorer: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getEventExplorer }), insightsRPCAtom: atom({ getFilterSchema }) }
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
const count = (n: number) => screen.findByText(`${n} events`)
const loadMore = () => fireEvent.click(screen.getByRole('button', { name: 'Load more events' }))
const END_LINE = 'Sorted lists stop at 200 events. Narrow the filters or the time range to see the rest.'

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
