import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Suspense } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  GetActivityFeedResponseSchema,
  GetProfileSessionsResponseSchema,
  GetProfileStatsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { formatDateTime } from '@/lib/timestamp'

const { getProfileSessions, getActivityFeed, getProfileStats, get, getByExternalId } = vi.hoisted(() => ({
  getProfileSessions: vi.fn(),
  getActivityFeed: vi.fn(),
  getProfileStats: vi.fn(),
  get: vi.fn(),
  getByExternalId: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getProfileSessions, getActivityFeed, getProfileStats }),
    profilesRPCAtom: atom({ get, getByExternalId }),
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

const ProfileShell = (await import('./_shell')).default
const { profileFamilyAtom } = await import('./_data')

const VISITOR = 'cookieless-Xk2v9QmT4rLw8bZp'
const start = new Date('2026-10-24T10:00:00Z')

const session = (id: string, eventCount: number, bot = false, startedAt = start) => ({
  sessionId: id,
  startedAt: timestampFromDate(startedAt),
  endedAt: timestampFromDate(new Date(startedAt.getTime() + 60_000)),
  eventCount: BigInt(eventCount),
  bot,
})

// Passive events are in no session, so how many there are besides is said on its own.
type Seen = { passive?: number; firstSeen?: Date; lastSeen?: Date | null; newest?: Date; newestIsBot?: boolean }
const respond = (
  sessions: ReturnType<typeof session>[],
  { passive = 0, firstSeen = start, lastSeen = start, newest = start, newestIsBot = false }: Seen = {},
) => {
  getProfileSessions.mockResolvedValue(create(GetProfileSessionsResponseSchema, { sessions }))
  const latest = {
    distinctId: VISITOR,
    kind: 'page_view',
    occurTime: timestampFromDate(newest),
    autoProperties: { $browser: 'Chrome', $city: 'Bengaluru', $country: 'IN', ...(newestIsBot && { $bot: 'true' }) },
  }
  const totalEvents = sessions.reduce((sum, { eventCount }) => sum + eventCount, BigInt(passive))
  getActivityFeed.mockResolvedValue(create(GetActivityFeedResponseSchema, { events: totalEvents ? [latest] : [] }))
  const stats = {
    totalEvents,
    firstSeen: timestampFromDate(firstSeen),
    lastSeen: lastSeen ? timestampFromDate(lastSeen) : undefined,
  }
  getProfileStats.mockResolvedValue(create(GetProfileStatsResponseSchema, { stats: totalEvents ? stats : undefined }))
}

const headerLoaded = () => screen.findByText('First seen')

// Awaited, or React never retries the shell once the visitor atom resolves.
const renderShell = async (path: string) => {
  const { hook, history } = memoryLocation({ path, record: true })
  await act(async () => {
    render(
      <Provider>
        <Router hook={hook}>
          <Route path="/p/:projectId/profiles/:profileId/*?">
            <Suspense fallback={null}>
              <ProfileShell>
                <p>tab body</p>
              </ProfileShell>
            </Suspense>
          </Route>
        </Router>
      </Provider>,
    )
  })
  return history
}

beforeEach(() => {
  for (const fn of [getProfileSessions, getActivityFeed, getProfileStats, get, getByExternalId]) fn.mockReset()
})

describe('cookieless visitor shell', () => {
  it('shows the visitor header without asking for a profile', async () => {
    respond([session('aaaaaaaa-1', 3), session('bbbbbbbb-2', 4)])
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    expect(screen.getByText(VISITOR)).toBeTruthy()
    expect(screen.getByText('7').nextSibling?.textContent).toBe('events')
    expect(screen.getByText('2').nextSibling?.textContent).toBe('sessions')
    expect(screen.getByText(/for one UTC day/)).toBeTruthy()
    expect(screen.getByText('tab body')).toBeTruthy()
    expect(get).not.toHaveBeenCalled()
    expect(getByExternalId).not.toHaveBeenCalled()
  })

  it('reads with bots included', async () => {
    respond([session('aaaaaaaa-1', 3)])
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    for (const fn of [getProfileStats, getProfileSessions, getActivityFeed]) {
      expect(fn.mock.calls[0][0]).toMatchObject({ distinctId: VISITOR, includeBots: true })
    }
  })

  // The newest event may be a passive one, which came in without them.
  it('counts all of their events, and says when they were last there themselves', async () => {
    const at = (time: string) => new Date(`2026-10-24T${time}:00Z`)
    const times = { firstSeen: at('09:00'), lastSeen: at('14:20'), newest: at('14:31') }
    respond([session('bbbbbbbb-2', 4), session('aaaaaaaa-1', 3)], { passive: 2, ...times })
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    expect(screen.getByText('9').nextSibling?.textContent).toBe('events')
    expect(screen.getByText('2').nextSibling?.textContent).toBe('sessions')
    expect(screen.getByText(formatDateTime(times.firstSeen))).toBeTruthy()
    expect(screen.getByText(formatDateTime(times.lastSeen))).toBeTruthy()
  })

  it('has no session and no time for somebody with passive events alone, and still lists those', async () => {
    respond([], { passive: 2, lastSeen: null })
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    expect(screen.getByText('2').nextSibling?.textContent).toBe('events')
    expect(screen.getByText('0').nextSibling?.textContent).toBe('sessions')
    expect(screen.queryByText('Last seen')).toBeNull()
    expect(screen.queryByText('Automated traffic')).toBeNull()
    expect(screen.getByText('tab body')).toBeTruthy()
  })

  it('never looks a visitor up as a profile', async () => {
    expect(await createStore().get(profileFamilyAtom(VISITOR))).toBeNull()
    expect(get).not.toHaveBeenCalled()
    expect(getByExternalId).not.toHaveBeenCalled()
  })

  it('offers only the Events and Sessions tabs', async () => {
    respond([session('aaaaaaaa-1', 3)])
    await renderShell(`/p/p1/profiles/${VISITOR}/sessions`)

    await headerLoaded()
    const tabs = screen.getAllByRole('link').map(a => [a.textContent, a.getAttribute('href')])
    expect(tabs).toEqual([
      ['Events', `/p/p1/profiles/${VISITOR}/events`],
      ['Sessions', `/p/p1/profiles/${VISITOR}/sessions`],
    ])
  })

  it.each(['', '/', '/properties', '/properties/'])('replaces "%s" with the events tab', async tail => {
    respond([session('aaaaaaaa-1', 3)])
    const history = await renderShell(`/p/p1/profiles/${VISITOR}${tail}`)

    await waitFor(() => expect(history).toEqual([`/p/p1/profiles/${VISITOR}/events`]))
  })

  it.each(['/events', '/sessions', '/sessions/aaaaaaaa-1'])('stays on %s', async tail => {
    respond([session('aaaaaaaa-1', 3)])
    const path = `/p/p1/profiles/${VISITOR}${tail}`
    const history = await renderShell(path)

    await screen.findByText('tab body')
    expect(history).toEqual([path])
  })

  it('says a visitor with no events has none, not that no profile exists', async () => {
    respond([])
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await screen.findByText('No events for this visitor')
    expect(screen.queryByText('No profile found')).toBeNull()
  })

  it('keeps the tabs up and retries when the summary fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    respond([session('aaaaaaaa-1', 3)])
    getProfileSessions.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await screen.findByText("Couldn't load this visitor's summary.")
    expect(screen.getByText('tab body')).toBeTruthy()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    await headerLoaded()
    expect(screen.queryByText("Couldn't load this visitor's summary.")).toBeNull()
  })

  it.each([
    [[true, true], true],
    [[true, false], false],
    [[false, true], false],
  ])('marks sessions %j as automated: %s', async (bots, automated) => {
    respond(bots.map((bot, i) => session(`session-${i}`, 1, bot)))
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    expect(screen.queryByText('Automated traffic') !== null).toBe(automated)
  })

  // Passive events are in no session, so without one only the events themselves say it.
  it.each([
    ['no session', [], true],
    ['a session of their own', [session('aaaaaaaa-1', 3)], false],
  ])('takes a newest event of a bot for automated traffic beside %s: %s', async (_, sessions, automated) => {
    respond(sessions, { passive: 1, newestIsBot: true })
    await renderShell(`/p/p1/profiles/${VISITOR}/events`)

    await headerLoaded()
    expect(screen.queryByText('Automated traffic') !== null).toBe(automated)
  })
})

describe('crawler shell', () => {
  const CRAWLER = 'crawler-gptbot'
  const firstSeen = new Date('2026-09-01T08:00:00Z')

  const respondCrawler = (requests: number) => {
    getProfileStats.mockResolvedValue(
      create(GetProfileStatsResponseSchema, {
        stats: requests ? { totalEvents: BigInt(requests), firstSeen: timestampFromDate(firstSeen) } : undefined,
      }),
    )
    const latest = {
      distinctId: CRAWLER,
      kind: 'crawler_request',
      occurTime: timestampFromDate(start),
      autoProperties: { $bot: true, $bot_reason: 'GPTBot', $crawler_company: 'OpenAI', $crawler_category: 'training' },
    }
    getActivityFeed.mockResolvedValue(create(GetActivityFeedResponseSchema, { events: requests ? [latest] : [] }))
  }

  // A crawler- id has no profile, so the person shell would say "No profile found" for every one.
  it('names the crawler from its own requests without asking for a profile', async () => {
    respondCrawler(1200)
    await renderShell(`/p/p1/profiles/${CRAWLER}/events`)

    expect(await screen.findByText('GPTBot')).toBeTruthy()
    expect(screen.getByText('OpenAI')).toBeTruthy()
    expect(screen.getByText('AI training')).toBeTruthy()
    expect(screen.getByText('1,200').nextSibling?.textContent).toBe('requests')
    expect(screen.getByText(formatDateTime(firstSeen))).toBeTruthy()
    expect(screen.getByText(formatDateTime(start))).toBeTruthy()
    expect(screen.getByText('tab body')).toBeTruthy()
    expect(screen.queryByText('No profile found')).toBeNull()
    expect(get).not.toHaveBeenCalled()
    expect(getByExternalId).not.toHaveBeenCalled()
    expect(getProfileStats.mock.calls[0][0]).toMatchObject({ distinctId: CRAWLER, includeBots: true })
    expect(getActivityFeed.mock.calls[0][0]).toMatchObject({ distinctId: CRAWLER, includeBots: true })
  })

  it('never looks a crawler up as a profile', async () => {
    expect(await createStore().get(profileFamilyAtom(CRAWLER))).toBeNull()
    expect(get).not.toHaveBeenCalled()
    expect(getByExternalId).not.toHaveBeenCalled()
  })

  it('keeps the tabs up and retries when the summary fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    respondCrawler(5)
    getProfileStats.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await renderShell(`/p/p1/profiles/${CRAWLER}/events`)

    await screen.findByText("Couldn't load this crawler's summary.")
    expect(screen.getByText('tab body')).toBeTruthy()
    expect(screen.queryByText('No requests from this crawler')).toBeNull()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(await screen.findByText('GPTBot')).toBeTruthy()
    expect(screen.queryByText("Couldn't load this crawler's summary.")).toBeNull()
  })

  it('replaces the overview with the events tab', async () => {
    respondCrawler(5)
    const history = await renderShell(`/p/p1/profiles/${CRAWLER}`)

    await waitFor(() => expect(history).toEqual([`/p/p1/profiles/${CRAWLER}/events`]))
  })

  it('says a crawler with no requests has none', async () => {
    respondCrawler(0)
    await renderShell(`/p/p1/profiles/${CRAWLER}/events`)

    await screen.findByText('No requests from this crawler')
  })
})

describe('person shell', () => {
  it('keeps the overview and all four tabs', async () => {
    get.mockResolvedValue({ profile: create(ProfileSchema, { id: 'd5kq0prof', externalId: 'user_42' }) })
    const path = '/p/p1/profiles/user_42'
    const history = await renderShell(path)

    await screen.findByText('tab body')
    expect(screen.getAllByRole('link').map(a => a.textContent)).toEqual([
      'Overview',
      'Events',
      'Sessions',
      'Properties',
    ])
    expect(history).toEqual([path])
    expect(getProfileSessions).not.toHaveBeenCalled()
  })
})
