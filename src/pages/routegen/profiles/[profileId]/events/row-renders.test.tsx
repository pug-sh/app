import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type ActivityEvent,
  ActivityEventSchema,
  type GetActivityFeedResponse,
  GetActivityFeedResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { themeModeAtom } from '@/data/theme.atoms'
import { formatClock, formatDateTime } from '@/lib/timestamp'
import { speak } from '@/test/speak'

const { getActivityFeed, getFilterSchema } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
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

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: 'user-1' }) }))

// A row formats its time on every draw, today's with the clock and older ones with the date, so the calls count the
// draws.
vi.mock('@/lib/timestamp', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/timestamp')>()
  return { ...actual, formatClock: vi.fn(actual.formatClock), formatDateTime: vi.fn(actual.formatDateTime) }
})

const UserActivity = (await import('./index.page')).default

const AT_LOAD = new Date(2026, 7, 19, 10, 0, 0)

const event = (eventId: string, at: Date) =>
  create(ActivityEventSchema, { eventId, kind: 'page_view', occurTime: timestampFromDate(at) })

const respond = (events: ActivityEvent[], nextPageToken = '') =>
  create(GetActivityFeedResponseSchema, { events, nextPageToken })

const draws = (at: Date) =>
  [...vi.mocked(formatClock).mock.calls, ...vi.mocked(formatDateTime).mock.calls].filter(
    ([d]) => d.getTime() === at.getTime(),
  ).length

beforeEach(() => {
  // The page's 30-second clock runs only when a test moves it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(AT_LOAD)
  getActivityFeed.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  window.history.replaceState(null, '', '/profiles/user-1/events')
})

afterEach(() => vi.useRealTimers())

describe('profile feed days', () => {
  // Load more regroups every event it holds, so a plain memo would draw every day again when the page lands.
  it('stay as drawn through Load more unless they gain events', async () => {
    const todayAt = new Date(2026, 7, 19, 9, 0)
    const yesterdayAt = new Date(2026, 7, 18, 20, 0)
    const laterYesterdayAt = new Date(2026, 7, 18, 18, 0)
    const olderAt = new Date(2026, 7, 15, 12, 0)
    getActivityFeed.mockResolvedValueOnce(respond([event('t1', todayAt), event('y1', yesterdayAt)], 'T2'))
    render(<UserActivity />)
    await screen.findByText('Load more events')
    const today = draws(todayAt)
    const yesterday = draws(yesterdayAt)
    expect(today).toBeGreaterThan(0)
    expect(yesterday).toBeGreaterThan(0)

    let answer = (_: GetActivityFeedResponse) => {}
    getActivityFeed.mockReturnValueOnce(new Promise<GetActivityFeedResponse>(resolve => (answer = resolve)))
    fireEvent.click(screen.getByText('Load more events'))
    expect(screen.queryByText('Load more events')).toBeNull()
    expect(draws(todayAt)).toBe(today)
    expect(draws(yesterdayAt)).toBe(yesterday)

    await act(async () => answer(respond([event('y2', laterYesterdayAt), event('o1', olderAt)])))
    expect(draws(laterYesterdayAt)).toBeGreaterThan(0)
    expect(draws(olderAt)).toBeGreaterThan(0)
    expect(draws(todayAt)).toBe(today)
  })

  it('start with a capital in a language that writes weekdays without one', async () => {
    speak('ru')
    getActivityFeed.mockResolvedValueOnce(respond([event('o1', new Date(2026, 7, 15, 12, 0))]))
    render(<UserActivity />)
    expect(await screen.findByText('Суббота, 15 августа')).toBeTruthy()
  })

  it('keep their relative times on the clock', async () => {
    const pastMidnight = new Date(2026, 7, 19, 0, 30, 0)
    vi.setSystemTime(pastMidnight)
    getActivityFeed.mockResolvedValueOnce(respond([event('y1', new Date(pastMidnight.getTime() - 3_585_000))]))
    render(<UserActivity />)
    await screen.findByText('59m ago')

    act(() => vi.advanceTimersByTime(30_000))
    expect(screen.getByText('1h ago')).toBeTruthy()
  })

  // An event's badge takes its colour from the palette App swaps on a theme change, and no prop says it moved.
  it('redraw on a theme change', async () => {
    const todayAt = new Date(2026, 7, 19, 9, 0)
    getActivityFeed.mockResolvedValueOnce(respond([event('t1', todayAt)]))
    render(<UserActivity />)
    await screen.findByText('page_view')
    await act(async () => {})
    const drawn = draws(todayAt)

    const store = getDefaultStore()
    act(() => store.set(themeModeAtom, store.get(themeModeAtom) === 'dark' ? 'light' : 'dark'))
    expect(draws(todayAt)).toBeGreaterThan(drawn)
  })
})
