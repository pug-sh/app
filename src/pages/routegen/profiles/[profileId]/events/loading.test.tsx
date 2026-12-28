import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ActivityEventSchema, GetActivityFeedResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { refusedBecause } from '@/test/rpc-errors'

const { getActivityFeed, params } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  params: { profileId: 'user-1' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const getFilterSchema = async () => create(GetFilterSchemaResponseSchema, {})
  return { activityRPCAtom: atom({ getActivityFeed }), insightsRPCAtom: atom({ getFilterSchema }) }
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

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: params.profileId }) }))

const UserActivity = (await import('./index.page')).default

const answer = (...kinds: string[]) =>
  create(GetActivityFeedResponseSchema, {
    events: kinds.map(kind => create(ActivityEventSchema, { eventId: kind, kind })),
  })

let land = (_: ReturnType<typeof answer>) => {}
let fail = (_: Error) => {}

const page = (store = createStore()) => (
  <Provider store={store}>
    <TooltipProvider>
      <UserActivity />
    </TooltipProvider>
  </Provider>
)

const visit = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(page(store)).unmount
  })
  return { store, unmount }
}

const visited = async () => {
  const { store, unmount } = await visit()
  await act(async () => land(answer('signup')))
  unmount()
  return store
}

beforeEach(() => {
  params.profileId = 'user-1'
  getActivityFeed.mockReset().mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        land = resolve
        fail = reject
      }),
  )
})

describe("a person's events", () => {
  // The first commit alone: an effect starts the request, and render() would have run it.
  it('never says there are none before the first answer', async () => {
    expect(renderToString(page())).not.toContain('No events found')
    await visit()
    expect(screen.queryByText('No events found')).toBeNull()
    await act(async () => land(answer()))
    expect(screen.getByText('No events found')).toBeTruthy()
  })

  it('starts a return visit from the rows it had', async () => {
    const store = await visited()
    await visit(store)
    expect(screen.getByText('signup')).toBeTruthy()

    await act(async () => land(answer('purchase')))
    expect(screen.getByText('purchase')).toBeTruthy()
    expect(screen.queryByText('signup')).toBeNull()
  })

  it('keeps those rows when asking again fails, and says so above them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = await visited()
    await visit(store)
    await act(async () => fail(new Error('down')))
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry.compareDocumentPosition(screen.getByText('signup')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('adds the next page under the rows it has', async () => {
    await visit()
    await act(async () => land({ ...answer('signup'), nextPageToken: 'more' }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more events' })))
    await act(async () => land(answer('purchase')))
    expect(screen.getByText('signup')).toBeTruthy()
    expect(screen.getByText('purchase')).toBeTruthy()
  })

  it('starts over when the server refuses the next page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await visit()
    await act(async () => land({ ...answer('signup'), nextPageToken: 'more' }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more events' })))
    await act(async () => fail(refusedBecause('INVALID_PAGE_TOKEN')))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(getActivityFeed.mock.lastCall![0].pageToken).toBe('')
  })

  it("never starts from another project's rows", async () => {
    const store = await visited()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    await visit(store)
    expect(screen.queryByText('signup')).toBeNull()
  })

  it('keeps its rows while another range loads, but not an empty answer', async () => {
    const pick = async (from: string, to: string) => {
      fireEvent.click(screen.getByText(from))
      await act(async () => void fireEvent.click(screen.getByText(to)))
    }
    await visit()
    await act(async () => land(answer('signup')))
    await pick('All time', 'Last 7 days')
    expect(screen.getByText('signup')).toBeTruthy()

    await act(async () => land(answer()))
    expect(screen.getByText('No events found')).toBeTruthy()
    await pick('Last 7 days', 'Last 30 days')
    expect(screen.queryByText('No events found')).toBeNull()
  })

  it("never starts from another person's rows", async () => {
    const store = await visited()
    params.profileId = 'user-2'
    await visit(store)
    expect(screen.queryByText('signup')).toBeNull()
  })
})
