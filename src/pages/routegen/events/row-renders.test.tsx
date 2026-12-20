import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type ActivityEvent,
  ActivityEventSchema,
  type GetEventExplorerResponse,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { themeModeAtom } from '@/data/theme.atoms'
import { formatDateTime } from '@/lib/timestamp'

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

// A row formats its time on every draw, so the calls count the draws.
vi.mock('@/lib/timestamp', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/timestamp')>()
  return { ...actual, formatDateTime: vi.fn(actual.formatDateTime) }
})

const EventExplorer = (await import('./index.page')).default

const AT_LOAD = new Date(2026, 7, 19, 10, 0, 0)

const event = (eventId: string, at: Date) =>
  create(ActivityEventSchema, { eventId, kind: 'page_view', occurTime: timestampFromDate(at) })

const respond = (events: ActivityEvent[], nextPageToken = '') =>
  create(GetEventExplorerResponseSchema, { events, nextPageToken })

const draws = (at: Date) => vi.mocked(formatDateTime).mock.calls.filter(([d]) => d.getTime() === at.getTime()).length

beforeEach(() => {
  // The page's 30-second clock runs only when a test moves it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(AT_LOAD)
  getEventExplorer.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

afterEach(() => vi.useRealTimers())

describe('event rows', () => {
  // Drawing every listed row again held the spinner, and the request behind it, for as long as the list was long.
  it('stay as drawn through Load more', async () => {
    const listedAt = new Date(2026, 7, 19, 9, 0)
    const olderAt = new Date(2026, 7, 19, 8, 0)
    getEventExplorer.mockResolvedValueOnce(respond([event('e1', listedAt)], 'tok2'))
    render(<EventExplorer />)
    await screen.findByText('Load more events')
    const drawn = draws(listedAt)
    expect(drawn).toBeGreaterThan(0)

    let answer = (_: GetEventExplorerResponse) => {}
    getEventExplorer.mockReturnValueOnce(new Promise<GetEventExplorerResponse>(resolve => (answer = resolve)))
    fireEvent.click(screen.getByText('Load more events'))
    expect(screen.queryByText('Load more events')).toBeNull()
    expect(draws(listedAt)).toBe(drawn)

    await act(async () => answer(respond([event('e2', olderAt)])))
    expect(draws(olderAt)).toBeGreaterThan(0)
    expect(draws(listedAt)).toBe(drawn)
  })

  it('keep their relative times on the clock', async () => {
    getEventExplorer.mockResolvedValueOnce(respond([event('e1', new Date(AT_LOAD.getTime() - 45_000))]))
    render(<EventExplorer />)
    await screen.findByText('just now')

    act(() => vi.advanceTimersByTime(30_000))
    expect(screen.getByText('1m ago')).toBeTruthy()
  })

  // A row's badge takes its colour from the palette App swaps on a theme change, and no prop says it moved.
  it('redraw on a theme change', async () => {
    const listedAt = new Date(2026, 7, 19, 9, 0)
    getEventExplorer.mockResolvedValueOnce(respond([event('e1', listedAt)]))
    render(<EventExplorer />)
    await screen.findByText('page_view')
    await act(async () => {})
    const drawn = draws(listedAt)

    const store = getDefaultStore()
    act(() => store.set(themeModeAtom, store.get(themeModeAtom) === 'dark' ? 'light' : 'dark'))
    expect(draws(listedAt)).toBeGreaterThan(drawn)
  })
})
