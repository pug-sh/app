import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, getConfig, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  type GetActivityFeedResponse,
  GetActivityFeedResponseSchema,
  type GetProfileStatsResponse,
  GetProfileStatsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { type GetResponse, GetResponseSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { TooltipProvider } from '@/components/ui/tooltip'

const rpc = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getByExternalId: vi.fn(),
  getActivityFeed: vi.fn(),
  getProfileSessions: vi.fn(),
  getProfileStats: vi.fn(),
  getFilterSchema: vi.fn(),
}))

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock('@/analytics/sentry', () => ({ reportError }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom(rpc), activityRPCAtom: atom(rpc), insightsRPCAtom: atom(rpc) }
})

const AppRouter = (await import('@/pages/router')).default
const { activeOrgAtom, activeProjectAtom, commitProjectsAtom } = await import('@/data/workspace.atoms')
// Loaded up front, so no test waits for a page's code.
await Promise.all([
  import('../index.page'),
  import('./index.page'),
  import('./events/index.page'),
  import('./sessions/index.page'),
])

const project = create(ProjectSchema, { id: 'p1', displayName: 'Test', orgId: 'o1' })

// Makes the calls wait for one answer, given when the test says so.
const hold = <T,>(...calls: Mock[]) => {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const answer = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  for (const call of calls) call.mockReset().mockReturnValue(answer)
  return {
    resolve,
    give: (value: T) => act(async () => resolve(value)),
    fail: (err: unknown) => act(async () => reject(err)),
  }
}

// Gives an answer outside act(), as a browser does: there React holds whatever replaces a Suspense fallback until 300ms
// after the last fallback showed. Waits turns of the event loop, not time, so a slow machine can't fail a test.
const land = (answer: () => void) =>
  getConfig().asyncWrapper(async () => {
    answer()
    for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve))
  })

// The app's own router, so the shell, its Suspense boundaries and the error screen are the real ones.
const visit = async (path: string) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1' }))
  store.set(commitProjectsAtom, { orgId: 'o1', projects: [project] })
  store.set(activeProjectAtom, project)
  const { hook, navigate } = memoryLocation({ path: `/p/p1/profiles/${path}` })
  await act(async () => {
    render(
      <Provider store={store}>
        <TooltipProvider>
          <Router hook={hook}>
            <AppRouter />
          </Router>
        </TooltipProvider>
      </Provider>,
    )
  })
  return (next: string) => act(async () => navigate(`/p/p1/profiles/${next}`))
}

const ada = create(GetResponseSchema, {
  profile: { id: 'd5kq0prof', externalId: 'user_42', properties: { name: 'Ada' } },
})
const threeToday = create(GetProfileStatsResponseSchema, {
  heatmap: [{ date: new Date().toISOString().slice(0, 10), count: 3n }],
})
const feed = (kind: string) => create(GetActivityFeedResponseSchema, { events: [{ eventId: 'e1', kind }] })

const tabs = () => screen.queryAllByRole('link').map(a => a.textContent)
const placeholder = () => screen.queryByRole('status', { name: 'Loading profile' })
const STRIP = 'Activity over the last 60 days: 3 events'

let lookup: ReturnType<typeof hold<GetResponse>>
let events: ReturnType<typeof hold<GetActivityFeedResponse>>
let stats: ReturnType<typeof hold<GetProfileStatsResponse>>

beforeEach(() => {
  // Both lookups, so no test depends on which one the page asks first.
  lookup = hold(rpc.get, rpc.getByExternalId)
  events = hold(rpc.getActivityFeed)
  stats = hold(rpc.getProfileStats)
  hold(rpc.getProfileSessions)
  rpc.getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

describe('a person page while the person is looked up', () => {
  // A fallback here would start React's 300ms over for the tab too. First in the file, since React.lazy only suspends
  // the first time it is drawn.
  it('draws the avatar with the rest of the header', async () => {
    await visit('user_42')
    await vi.dynamicImportSettled()

    await land(() => lookup.resolve(ada))

    expect(placeholder()).toBeNull()
    expect(document.querySelector('img[src^="data:image/svg"]')).toBeTruthy()
  })

  it.each([
    ["the Overview's stats", '', rpc.getProfileStats],
    ["the Overview's recent events", '', rpc.getActivityFeed],
    ['the Events tab', '/events', rpc.getActivityFeed],
    ['the Sessions tab', '/sessions', rpc.getProfileSessions],
  ])('draws the tabs and loads %s', async (_, tab, request) => {
    await visit(`user_42${tab}`)

    await waitFor(() => expect(request.mock.calls.map(([req]) => req.distinctId)).toEqual(['user_42']))
    expect(tabs()).toEqual(['Overview', 'Events', 'Sessions', 'Properties'])
    expect(placeholder()).toBeTruthy()
  })

  it('fills the header in without restarting the tab', async () => {
    await visit('user_42/events')
    await waitFor(() => expect(rpc.getActivityFeed).toHaveBeenCalledOnce())

    await lookup.give(ada)

    expect(await screen.findByText('Ada')).toBeTruthy()
    expect(placeholder()).toBeNull()
    expect(rpc.getActivityFeed).toHaveBeenCalledOnce()
  })

  it("shows none of one person's events under the next", async () => {
    const goTo = await visit('user_42/events')
    await waitFor(() => expect(rpc.getActivityFeed).toHaveBeenCalledOnce())
    await events.give(feed('first_visit'))
    expect(await screen.findByText('first_visit')).toBeTruthy()

    events = hold(rpc.getActivityFeed)
    await goTo('user_43/events')

    await waitFor(() => expect(rpc.getActivityFeed).toHaveBeenCalledOnce())
    expect(screen.queryByText('first_visit')).toBeNull()
  })

  it('replaces the tabs when nobody has that id', async () => {
    await visit('nobody/events')
    await waitFor(() => expect(tabs()).toHaveLength(4))

    await lookup.fail(new ConnectError('profile not found', Code.NotFound))

    expect(await screen.findByText('No profile found')).toBeTruthy()
    expect(tabs()).toEqual([])
  })

  it('replaces the tabs with the error screen when the lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await visit('user_42/events')
    await waitFor(() => expect(tabs()).toHaveLength(4))

    await lookup.fail(new ConnectError('down', Code.Unavailable))

    expect(await screen.findByText('Something went wrong on this page')).toBeTruthy()
    expect(tabs()).toEqual([])
  })
})

describe('the overview while the person is looked up', () => {
  const DOWN = "The server isn't available right now. Try again in a few minutes."
  it('shows the activity strip as soon as the stats land', async () => {
    await visit('user_42')
    await waitFor(() => expect(rpc.getProfileStats).toHaveBeenCalledOnce())

    await land(() => stats.resolve(threeToday))

    expect(screen.queryByRole('img', { name: STRIP })).toBeTruthy()
    expect(placeholder()).toBeTruthy()
  })

  // The traits sit above the events, so drawing the events first would push them down.
  it('brings the recent events in with the traits, not before', async () => {
    await visit('user_42')
    await waitFor(() => expect(rpc.getActivityFeed).toHaveBeenCalledOnce())
    await events.give(feed('first_visit'))
    expect(screen.queryByText('first_visit')).toBeNull()

    await lookup.give(ada)

    expect(await screen.findByText('Identified properties')).toBeTruthy()
    expect(screen.getByText('first_visit')).toBeTruthy()
    expect(rpc.getActivityFeed).toHaveBeenCalledOnce()
  })

  it('never says there are none before the recent events land', async () => {
    await visit('user_42')
    await lookup.give(ada)
    expect(await screen.findByText('Recent activity')).toBeTruthy()
    expect(screen.queryByText('No events yet for this profile.')).toBeNull()

    await events.give(create(GetActivityFeedResponseSchema, {}))
    expect(screen.getByText('No events yet for this profile.')).toBeTruthy()
  })

  it('says the recent events failed once the traits are in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await visit('user_42')
    await waitFor(() => expect(rpc.getActivityFeed).toHaveBeenCalledOnce())
    await events.fail(new ConnectError('down', Code.Unavailable))
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    await lookup.give(ada)

    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(screen.getByText(DOWN)).toBeTruthy()
  })

  it('keeps a failed activity strip, and its retry, to itself', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await visit('user_42')
    await waitFor(() => expect(rpc.getProfileStats).toHaveBeenCalledOnce())
    await stats.fail(new ConnectError('down', Code.Unavailable))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByText(DOWN)).toBeTruthy()
    await lookup.give(ada)
    await events.give(feed('first_visit'))
    expect(await screen.findByText('first_visit')).toBeTruthy()

    stats = hold(rpc.getProfileStats)
    await act(async () => fireEvent.click(retry))

    expect(rpc.getProfileStats).toHaveBeenCalledOnce()
    expect(retry.textContent).toMatch(/^Retrying/)
    expect(screen.getByText('first_visit')).toBeTruthy()

    await stats.give(threeToday)
    expect(await screen.findByRole('img', { name: STRIP })).toBeTruthy()
  })
})

describe('a person page after a failure', () => {
  // Each atom keeps what it got for the whole session, a failure included.
  it.each([
    ['a person', 'user_42/events', [rpc.get, rpc.getByExternalId], Code.Unavailable],
    ["a person's activity", 'user_42', [rpc.getProfileStats], Code.PermissionDenied],
    ['a cookieless visitor', 'cookieless-1/events', [rpc.getProfileSessions], Code.PermissionDenied],
    ['a crawler', 'crawler-1/events', [rpc.getProfileStats], Code.PermissionDenied],
  ])('asks for %s again on Try again', async (_, path, calls, code) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = hold(...calls)
    await visit(path)
    await first.fail(new ConnectError('down', code))
    const tryAgain = await screen.findByRole('button', { name: 'Try again' })

    hold(...calls)
    await act(async () => fireEvent.click(tryAgain))

    expect(calls.flatMap(call => call.mock.calls)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('asks for the person again on a later visit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.list.mockImplementation(async function* () {})
    const goTo = await visit('user_42/events')
    await lookup.fail(new ConnectError('down', Code.Unavailable))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
    await goTo('')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    hold(rpc.get, rpc.getByExternalId)
    await goTo('user_42/events')

    expect(placeholder()).toBeTruthy()
  })

  it("keeps the page when the avatar's code fails to load", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.doMock('../_avatar', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    onTestFinished(() => vi.doUnmock('../_avatar'))
    await visit('user_42')

    await lookup.give(ada)

    expect(await screen.findByText('Identified properties')).toBeTruthy()
    // The download can fail after the page is drawn.
    await waitFor(() => expect(reportError).toHaveBeenCalledOnce())
  })
})
