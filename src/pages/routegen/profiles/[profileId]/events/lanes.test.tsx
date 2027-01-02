import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type ActivityEvent,
  ActivityEventSchema,
  GetActivityFeedResponseSchema,
  GetProfileSessionsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'

const { getActivityFeed, getProfileSessions } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  getProfileSessions: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const getFilterSchema = async () => create(GetFilterSchemaResponseSchema, {})
  return {
    activityRPCAtom: atom({ getActivityFeed, getProfileSessions }),
    insightsRPCAtom: atom({ getFilterSchema }),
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

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: 'user-1' }) }))

const UserActivity = (await import('./index.page')).default

const NOON = new Date(2026, 7, 19, 12, 0)

let next = 0
const event = (kind: string, sessionId: string, at = NOON) =>
  create(ActivityEventSchema, { eventId: `e${++next}`, kind, sessionId, occurTime: timestampFromDate(at) })
const passive = (kind: string, sessionId: string) => ({ ...event(kind, sessionId), passive: true })
const call = (sessionId: string, at = NOON) => ({
  ...event('mcp_tool_called', sessionId, at),
  customProperties: { clientName: 'claude-ai' },
})

// Newest first, as the feed serves them.
const feed = (events: ActivityEvent[], nextPageToken = '') =>
  getActivityFeed.mockResolvedValueOnce(create(GetActivityFeedResponseSchema, { events, nextPageToken }))
// Each session by its id, with the name of the assistant whose it is, or none for a visit.
const sessions = (names: Record<string, string | undefined>) =>
  create(GetProfileSessionsResponseSchema, {
    sessions: Object.entries(names).map(([sessionId, name]) => ({
      sessionId,
      assistant: name === undefined ? undefined : { name },
    })),
  })

const visit = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(
      <Provider store={store}>
        <TooltipProvider>
          <UserActivity />
        </TooltipProvider>
      </Provider>,
    ).unmount
  })
  return { store, unmount }
}
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  getActivityFeed.mockReset()
  getProfileSessions.mockReset().mockResolvedValue(sessions({}))
})

describe('a passive event within a session', () => {
  // What each row draws of the one lane beside it.
  const marks = () =>
    [...document.querySelectorAll('.border-l.border-dashed, .bg-muted-foreground\\/40')].map(mark =>
      mark.classList.contains('border-dashed') ? 'dashed' : 'solid',
    )

  it('is marked like any other event that is not in it', async () => {
    feed([event('click', 'visit'), passive('payment_failed', 'visit'), event('page_view', 'visit')])
    await visit()
    expect(marks()).toEqual(['solid', 'dashed', 'solid'])
  })
})

describe("an assistant's session", () => {
  it('has its name from the server, which is asked for all of it', async () => {
    feed([call('chat')])
    getProfileSessions.mockResolvedValue(sessions({ chat: 'claude-ai' }))
    await visit()
    expect(screen.getByText('Claude')).toBeTruthy()
    // With a time range the server goes by the events in it alone.
    expect(getProfileSessions.mock.calls.map(([request]) => request)).toEqual([
      { distinctId: 'user-1', pageSize: 1000, includeBots: true },
    ])
  })

  it.each([
    ['a filter holds back its page views', [call('visit')]],
    ['they came before midnight', [call('visit'), event('page_view', 'visit', new Date(2026, 7, 18, 23, 58))]],
  ])('is no visit that only looks like one, as when %s', async (_, events) => {
    feed(events)
    getProfileSessions.mockResolvedValue(sessions({ visit: undefined }))
    await visit()
    expect(screen.getAllByText('visit').length).toBeGreaterThan(0)
    expect(screen.queryByText('Claude')).toBeNull()
  })

  it('has just its id until the answer is there, and without one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = (_: Error) => {}
    getProfileSessions.mockReturnValue(new Promise((_, reject) => (fail = reject)))
    feed([call('chat')])
    await visit()
    expect(screen.getByText('chat')).toBeTruthy()
    expect(screen.queryByText('Claude')).toBeNull()

    await act(async () => fail(new Error('down')))
    expect(screen.getByText('chat')).toBeTruthy()
    expect(screen.queryByText('Claude')).toBeNull()
  })

  it('is asked for again with a fresh load, and not with the next page', async () => {
    feed([call('chat')], 'more')
    await visit()
    expect(getProfileSessions).toHaveBeenCalledTimes(1)

    feed([call('chat')])
    await press('Load more events')
    expect(getProfileSessions).toHaveBeenCalledTimes(1)

    feed([call('chat')])
    await press('Refresh activity')
    expect(getProfileSessions).toHaveBeenCalledTimes(2)
  })

  it('is asked for when a later page has the first of them', async () => {
    feed([event('page_view', 'visit')], 'more')
    await visit()
    expect(getProfileSessions).not.toHaveBeenCalled()

    feed([call('chat')])
    getProfileSessions.mockResolvedValue(sessions({ visit: undefined, chat: 'claude-ai' }))
    await press('Load more events')
    expect(screen.getByText('Claude')).toBeTruthy()
  })

  it('keeps its name on a return visit, while all of it is asked for again', async () => {
    feed([call('chat')])
    getProfileSessions.mockResolvedValue(sessions({ chat: 'claude-ai' }))
    const { store, unmount } = await visit()
    unmount()

    getActivityFeed.mockReturnValue(new Promise(() => {}))
    await visit(store)
    expect(screen.getByText('Claude')).toBeTruthy()
    expect(getProfileSessions).toHaveBeenCalledTimes(1)
  })

  // Hardly anybody has one, and everybody else is spared the request.
  it('is not asked for where an assistant did nothing', async () => {
    feed([event('click', 'visit'), passive('mcp_tools_listed', 'chat'), event('page_view', 'visit')])
    await visit()
    expect(screen.getByText('visit')).toBeTruthy()
    expect(getProfileSessions).not.toHaveBeenCalled()
  })
})
