import { inspect } from 'node:util'
import { clone, create } from '@bufbuild/protobuf'
import { durationMs, timestampDate, timestampFromDate, timestampFromMs } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  type SharedDashboardsServiceQueryRequest,
  SharedDashboardsServiceQueryResponseSchema,
  type SharedDashboardsServiceUnlockRequest,
} from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { holdsText } from '@/lib/lazy'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import { typeText } from '@/test/type-text'
import SharedDashboard from './shared-dashboard'

const { query, unlock } = vi.hoisted(() => ({ query: vi.fn(), unlock: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    sharedDashboardsRPCAtom: atom({ query, unlock }),
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({}),
  }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const KEY = 'pug:viewerTokens'
const PASSWORD = 'open sesame'
const TOKEN = 'the token of this password'
const NEEDS_PASSWORD = 'This page needs a password'
const HOUR_MS = 60 * 60 * 1000
const inDays = (days: number) => Date.now() + days * 24 * HOUR_MS

const board = create(SharedDashboardsServiceQueryResponseSchema, {
  dashboard: {
    id: 'traffic',
    displayName: 'Traffic',
    defaultTimeRange: TimeRangePreset.LAST_7_DAYS,
    defaultGranularity: Granularity.DAY,
    tiles: [
      {
        tile: {
          id: 'visitors',
          displayName: 'Visitors',
          content: {
            case: 'insight',
            value: {
              spec: {
                insightType: InsightType.TRENDS,
                events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }],
              },
            },
          },
        },
        outcome: { case: 'result', value: { result: { case: 'trends', value: { series: [] } } } },
      },
    ],
  },
  reportingTimezone: 'Asia/Kolkata',
})

// As the server does: an answer only for the token that the right password gives.
const answerFor = (token: string, password: string) => {
  query.mockImplementation(async ({ viewerToken }: SharedDashboardsServiceQueryRequest) => {
    if (viewerToken !== token) throw refusedBecause('SHARE_PASSWORD_REQUIRED', Code.PermissionDenied)
    return board
  })
  unlock.mockImplementation(async (asked: SharedDashboardsServiceUnlockRequest) => {
    if (asked.password !== password) throw refusedBecause('SHARE_PASSWORD_WRONG', Code.PermissionDenied)
    return { viewerToken: token, expireTime: timestampFromMs(inDays(7)) }
  })
}

const keepToken = (token: string, until = inDays(7)) =>
  localStorage.setItem(KEY, JSON.stringify({ 'share-1': { token, until } }))

const mount = () =>
  render(
    <Provider store={createStore()}>
      <Router hook={memoryLocation({ path: '/shared/share-1' }).hook}>
        <Route path="/shared/:shareId">
          <SharedDashboard />
        </Route>
      </Router>
    </Provider>,
  )

const field = () => screen.getByLabelText<HTMLInputElement>('Password')
const give = async (password: string) => {
  await screen.findByText(NEEDS_PASSWORD)
  fireEvent.change(field(), { target: { value: password } })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open' })))
}

const quietConsole = () => {
  const written = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => written.mockRestore())
  return written
}

beforeEach(() => {
  localStorage.clear()
  query.mockReset()
  unlock.mockReset()
  answerFor(TOKEN, PASSWORD)
})

it('asks for the password, and shows nothing of the page', async () => {
  await act(async () => mount())
  expect(await screen.findByRole('heading', { name: NEEDS_PASSWORD })).toBeTruthy()
  expect(document.body.textContent).toBe(`Pug${NEEDS_PASSWORD}Whoever sent you the link knows it.Open`)
  expect(document.activeElement).toBe(field())
  expect(query.mock.calls.map(([asked]) => [asked.shareId, asked.viewerToken])).toEqual([['share-1', undefined]])
})

it('opens with the right password, and by itself on the next visit', async () => {
  await act(async () => mount())
  await give(PASSWORD)
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
  expect(unlock).toHaveBeenCalledExactlyOnceWith({ shareId: 'share-1', password: PASSWORD })
  expect(query).toHaveBeenCalledTimes(2)

  cleanup()
  query.mockClear()
  await act(async () => mount())
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ viewerToken: TOKEN }), expect.anything())
})

it('is done with the question while the page is on its way', async () => {
  await act(async () => mount())
  await screen.findByText(NEEDS_PASSWORD)
  let arrive = () => {}
  // Made up front: the page asks in a timer, and an answer given before that would be lost.
  query.mockReturnValue(new Promise(resolve => (arrive = () => resolve(board))))
  await give(PASSWORD)
  expect(screen.queryByText(NEEDS_PASSWORD)).toBeNull()

  await act(async () => arrive())
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
})

// By a clock that runs ahead, every token has ended as it comes, and the right password would never open the page.
it("lets the server judge a token that has ended by this browser's clock", async () => {
  keepToken(TOKEN, inDays(-1))
  await act(async () => mount())
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(1)
})

it('asks for the password once the server refuses the token, and not the server again', async () => {
  keepToken('the token of an earlier password')
  await act(async () => mount())
  expect(await screen.findByText(NEEDS_PASSWORD)).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(query).toHaveBeenCalledTimes(1)

  await give(PASSWORD)
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
})

it.each([
  ['a wrong one', () => {}, 'Wrong password. Try again.'],
  // Nobody can have set it, and the server gives no reason of ours.
  [
    'one longer than the server takes',
    () => unlock.mockRejectedValue(new ConnectError('validation error: password: too long', Code.InvalidArgument)),
    'Wrong password. Try again.',
  ],
  [
    'one after too many wrong ones',
    () => unlock.mockRejectedValue(refusedBecause('SHARE_UNLOCK_LIMIT', Code.ResourceExhausted)),
    'Too many wrong passwords. Try again later.',
  ],
  [
    'one while the server is down',
    () => unlock.mockRejectedValue(new ConnectError('HTTP 503', Code.Unavailable)),
    "The server isn't available right now. Try again in a few minutes.",
  ],
  [
    'one without a connection',
    () => unlock.mockRejectedValue(new ConnectError('Failed to fetch', Code.Unknown)),
    'Something went wrong. Please try again.',
  ],
])('says what is wrong with %s, and is ready for another', async (_, answer, message) => {
  answer()
  await act(async () => mount())
  await give('a guess')
  expect(screen.getByRole('alert').textContent).toBe(message)
  expect(field().value).toBe('a guess')
  // The form takes the focus and selects the text in a timer.
  await waitFor(() => expect([field().selectionStart, field().selectionEnd]).toEqual([0, 'a guess'.length]))
  expect(document.activeElement).toBe(field())

  fireEvent.change(field(), { target: { value: 'another' } })
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(query).toHaveBeenCalledTimes(1)
})

// A tab never reloads by itself over typed text (`lib/fresh-tab.ts`).
it('counts as typed text once it is shown, too', async () => {
  await act(async () => mount())
  await screen.findByText(NEEDS_PASSWORD)
  expect(holdsText()).toBe(false)
  typeText(field(), 'open')
  expect(holdsText()).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
  expect(holdsText()).toBe(true)
})

it('sends no empty password', async () => {
  await act(async () => mount())
  await give('')
  expect(screen.getByRole('alert').textContent).toBe('Enter the password')
  expect(unlock).not.toHaveBeenCalled()
})

it('says that the page is gone when it stops being shared meanwhile', async () => {
  await act(async () => mount())
  await screen.findByText(NEEDS_PASSWORD)
  const gone = () => Promise.reject(refusedBecause('DASHBOARD_NOT_FOUND', Code.NotFound))
  query.mockImplementation(gone)
  unlock.mockImplementation(gone)
  await give(PASSWORD)
  expect(await screen.findByText("This page isn't available")).toBeTruthy()
})

const tellOtherTabs = (newValue: string) => {
  localStorage.setItem(KEY, newValue)
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue, storageArea: localStorage }))
}

it('opens by itself once the password is given in another tab', async () => {
  await act(async () => mount())
  await screen.findByText(NEEDS_PASSWORD)
  act(() => tellOtherTabs(JSON.stringify({ 'share-1': { token: TOKEN, until: inDays(7) } })))
  expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
})

const choose = async (chip: string, option: string) => {
  fireEvent.click(await screen.findByText(chip))
  await act(async () => fireEvent.click(screen.getByText(option)))
}

// The project's zone comes with an answer. Without it the picked days start at midnight in UTC, and the first is cut.
it('goes back to the picked dates after a password that changed meanwhile', async () => {
  keepToken(TOKEN)
  await inZoneAsync('America/Los_Angeles', async () => {
    await act(async () => mount())
    await screen.findByRole('heading', { name: 'Traffic' })
    answerFor('the token of the new password', 'a new password')
    await choose('time', 'Last 30 days')
    expect(await screen.findByText(NEEDS_PASSWORD)).toBeTruthy()
    expect(screen.queryByText('Traffic')).toBeNull()
    // Or the tab could reload by itself meanwhile, and the dates would be gone.
    expect(holdsReloadBack()).toBe(true)

    await give('a new password')
    expect(await screen.findByRole('heading', { name: 'Traffic' })).toBeTruthy()
  })
  expect(screen.getByText('time').closest('button')?.textContent).toContain('Last 30 days')
  const istClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
  expect(istClock.format(timestampDate(query.mock.lastCall?.[0].timeRange.from))).toBe('00:00')
})

it('takes an old answer down when the server asks for the password instead of a newer one', async () => {
  const written = quietConsole()
  keepToken(TOKEN)
  query.mockImplementation(async ({ maxAge }: SharedDashboardsServiceQueryRequest) => {
    if (maxAge && durationMs(maxAge) !== 24 * HOUR_MS) {
      throw refusedBecause('SHARE_PASSWORD_REQUIRED', Code.PermissionDenied)
    }
    const old = clone(SharedDashboardsServiceQueryResponseSchema, board)
    const outcome = old.dashboard?.tiles[0].outcome
    if (outcome?.case === 'result') outcome.value.computedAt = timestampFromDate(new Date(Date.now() - 3 * HOUR_MS))
    return old
  })
  await act(async () => mount())
  expect(await screen.findByText(NEEDS_PASSWORD)).toBeTruthy()
  expect(screen.queryByText('Traffic')).toBeNull()
  expect(written).not.toHaveBeenCalled()
})

it('writes neither the password nor the token to the console', async () => {
  const written = quietConsole()
  await act(async () => mount())
  unlock.mockRejectedValueOnce(new ConnectError('HTTP 503', Code.Unavailable))
  await give(PASSWORD)
  query.mockRejectedValueOnce(new ConnectError('HTTP 503', Code.Unavailable))
  await give(PASSWORD)
  expect(await screen.findByText("Couldn't load this page")).toBeTruthy()

  const lines = inspect(written.mock.calls, { depth: 9 })
  expect(lines).toContain('Query failed')
  expect(lines).not.toContain(PASSWORD)
  expect(lines).not.toContain(TOKEN)
})

// A browser otherwise fills in the visitor's own password for Pug, and offers to save this one over it.
it("gives the browser a name of the link's own to save the password under", async () => {
  await act(async () => mount())
  await screen.findByText(NEEDS_PASSWORD)
  const name = field().form?.querySelector<HTMLInputElement>('[autocomplete="username"]')
  expect(name?.value).toBe('share-1')
  expect(field().autocomplete).toBe('current-password')
})

it('marks its text', async () => {
  speakTestLanguage()
  await act(async () => mount())
  expect(await screen.findByText(wide(NEEDS_PASSWORD))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['Pug'])
})
