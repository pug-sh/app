import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type Profile, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { formatDateTime } from '@/lib/timestamp'

const { list, getFilterSchema } = vi.hoisted(() => ({ list: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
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

// A row formats its last seen time on every draw, so the calls count the draws.
vi.mock('@/lib/timestamp', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/timestamp')>()
  return { ...actual, formatDateTime: vi.fn(actual.formatDateTime) }
})

const Profiles = (await import('./index.page')).default

const AT_LOAD = new Date(2026, 7, 19, 10, 0, 0)
const FIRST_SEEN = new Date(2026, 7, 1, 10, 0, 0)

const profile = (id: string, lastSeen: Date) =>
  create(ProfileSchema, {
    id,
    activity: { lastSeen: timestampFromDate(lastSeen), firstSeen: timestampFromDate(FIRST_SEEN) },
  })

type Page = { profiles: Profile[]; nextPageToken: string }

const stream = (answer: Page | Promise<Page>) =>
  (async function* () {
    yield await answer
  })()

const draws = (at: Date) => vi.mocked(formatDateTime).mock.calls.filter(([d]) => d.getTime() === at.getTime()).length

beforeEach(() => {
  // The page's 30-second clock runs only when a test moves it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(AT_LOAD)
  list.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  window.history.replaceState(null, '', '/profiles')
  getDefaultStore().set(includeBotsAtom, false)
})

afterEach(() => vi.useRealTimers())

describe('profile rows', () => {
  // Drawing every listed row again held the spinner, and the request behind it, for as long as the list was long.
  it('stay as drawn through Load more', async () => {
    const listedSeen = new Date(2026, 7, 19, 9, 0)
    const nextSeen = new Date(2026, 7, 19, 8, 0)
    list.mockImplementationOnce(() => stream({ profiles: [profile('a', listedSeen)], nextPageToken: 'T1' }))
    render(<Profiles />)
    await screen.findByText('Load more profiles')
    const drawn = draws(listedSeen)
    expect(drawn).toBeGreaterThan(0)

    let answer = (_: Page) => {}
    list.mockImplementationOnce(() => stream(new Promise<Page>(resolve => (answer = resolve))))
    fireEvent.click(screen.getByText('Load more profiles'))
    expect(screen.queryByText('Load more profiles')).toBeNull()
    expect(draws(listedSeen)).toBe(drawn)

    await act(async () => answer({ profiles: [profile('b', nextSeen)], nextPageToken: '' }))
    expect(draws(nextSeen)).toBeGreaterThan(0)
    expect(draws(listedSeen)).toBe(drawn)
  })

  it('keep their last seen times on the clock', async () => {
    list.mockImplementationOnce(() =>
      stream({ profiles: [profile('a', new Date(AT_LOAD.getTime() - 45_000))], nextPageToken: '' }),
    )
    render(<Profiles />)
    await screen.findByText('just now')

    act(() => vi.advanceTimersByTime(30_000))
    expect(screen.getByText('1m ago')).toBeTruthy()
  })
})
