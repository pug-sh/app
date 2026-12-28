import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ActivityEventSchema, GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { writePropFiltersParam } from '@/hooks/use-filter-query-params'
import { refusedBecause } from '@/test/rpc-errors'

const { getEventExplorer } = vi.hoisted(() => ({ getEventExplorer: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const getFilterSchema = async () => create(GetFilterSchemaResponseSchema, {})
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

const EventExplorer = (await import('./index.page')).default

const answer = (...kinds: string[]) =>
  create(GetEventExplorerResponseSchema, {
    events: kinds.map(kind => create(ActivityEventSchema, { eventId: kind, kind })),
  })

let land = (_: ReturnType<typeof answer>) => {}
let fail = (_: Error) => {}

const page = (store = createStore()) => (
  <Provider store={store}>
    <EventExplorer />
  </Provider>
)

const visit = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(page(store)).unmount
  })
  return { store, unmount }
}

const filterByCountry = () =>
  writePropFiltersParam([
    { property: '$country', source: PropertySource.AUTO, operator: FilterOperator.EQUALS, kind: 'single', value: 'IN' },
  ])

beforeEach(() => {
  window.history.replaceState(null, '', '/events')
  getEventExplorer.mockReset().mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        land = resolve
        fail = reject
      }),
  )
})

describe('events before their first answer', () => {
  // The first commit alone: an effect starts the request, and render() would have run it.
  it('never says there are none', () => {
    const html = renderToString(page())
    expect(html).not.toContain('No events found')
    expect(html).toContain('User / Session')
  })

  it('says there are none once the answer is empty, and keeps saying it through a refresh', async () => {
    await visit()
    expect(screen.queryByText('No events found')).toBeNull()
    await act(async () => land(answer()))
    expect(screen.getByText('No events found')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('Refresh events'))
    expect(screen.getByText('No events found')).toBeTruthy()
  })
})

it('keeps its rows while a changed filter loads, but not an empty answer', async () => {
  const toggleBots = () => act(async () => void fireEvent.click(screen.getByText(/^Bots /)))
  await visit()
  await act(async () => land(answer('signup')))
  await toggleBots()
  expect(screen.getByText('signup')).toBeTruthy()

  await act(async () => land(answer()))
  expect(screen.getByText('No events found')).toBeTruthy()
  await toggleBots()
  expect(screen.queryByText('No events found')).toBeNull()
})

it("never takes another range's empty answer for its own", async () => {
  await visit()
  await act(async () => land(answer()))
  fireEvent.click(screen.getByText('Last 30 days'))
  await act(async () => void fireEvent.click(screen.getByText('Last 7 days')))
  expect(screen.queryByText('No events found')).toBeNull()
})

it('adds the next page under the rows it has', async () => {
  await visit()
  await act(async () => land({ ...answer('signup'), nextPageToken: 'more' }))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more events' })))
  await act(async () => land(answer('purchase')))
  expect(screen.getByText('signup')).toBeTruthy()
  expect(screen.getByText('purchase')).toBeTruthy()
})

it('says under its rows that the next page failed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await visit()
  await act(async () => land({ ...answer('signup'), nextPageToken: 'more' }))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more events' })))
  await act(async () => fail(new Error('down')))
  const retry = screen.getByRole('button', { name: 'Retry' })
  expect(retry.compareDocumentPosition(screen.getByText('signup')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
})

it('starts over when the server refuses the next page', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await visit()
  await act(async () => land({ ...answer('signup'), nextPageToken: 'more' }))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more events' })))
  await act(async () => fail(refusedBecause('INVALID_PAGE_TOKEN')))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
  expect(getEventExplorer.mock.lastCall![0].pageToken).toBe('')
})

describe('coming back to events', () => {
  afterEach(() => vi.useRealTimers())

  const visited = async () => {
    const { store, unmount } = await visit()
    await act(async () => land(answer('signup')))
    unmount()
    return store
  }

  it("never starts from another project's rows", async () => {
    const store = await visited()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    await visit(store)
    expect(screen.queryByText('signup')).toBeNull()
  })

  it('starts from them minutes later too', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const store = await visited()
    vi.setSystemTime(Date.now() + 5 * 60_000)
    await visit(store)
    expect(screen.getByText('signup')).toBeTruthy()
  })

  it('starts from the rows it had while it asks again', async () => {
    const store = await visited()
    await visit(store)
    expect(screen.getByText('signup')).toBeTruthy()

    await act(async () => land(answer('purchase')))
    expect(screen.getByText('purchase')).toBeTruthy()
    expect(screen.queryByText('signup')).toBeNull()
  })

  // Under a hundred of them, it went unseen.
  it('keeps those rows when that fails, and says so above them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = await visited()
    await visit(store)
    await act(async () => fail(new Error('down')))
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry.compareDocumentPosition(screen.getByText('signup')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("never starts from another filter's rows", async () => {
    const store = await visited()
    filterByCountry()
    await visit(store)
    expect(screen.queryByText('signup')).toBeNull()
  })
})

// The paper cut off its last column, which says who did an event (lib/print-width.ts).
it('marks the box of its table as what fits the paper', async () => {
  await visit()
  expect(screen.getByRole('table').parentElement?.hasAttribute('data-fits-paper')).toBe(true)
})
