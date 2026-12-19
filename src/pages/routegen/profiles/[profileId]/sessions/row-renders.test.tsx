import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetProfileSessionsResponseSchema, ProfileSessionSchema } from '@/api/genproto/shared/activity/v1/activity_pb'

const { getProfileSessions } = vi.hoisted(() => ({ getProfileSessions: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getProfileSessions }) }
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

const ProfileSessions = (await import('./index.page')).default

const AT_LOAD = new Date(2026, 7, 19, 10, 0, 0)

beforeEach(() => {
  // The page's 30-second clock runs only when a test moves it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(AT_LOAD)
  getProfileSessions.mockReset()
})

afterEach(() => vi.useRealTimers())

describe('session rows', () => {
  it('keep their relative times on the clock', async () => {
    const startedAt = new Date(AT_LOAD.getTime() - 45_000)
    getProfileSessions.mockResolvedValueOnce(
      create(GetProfileSessionsResponseSchema, {
        sessions: [create(ProfileSessionSchema, { sessionId: 's1', startedAt: timestampFromDate(startedAt) })],
      }),
    )
    render(<ProfileSessions />)
    await screen.findByText('just now')

    act(() => vi.advanceTimersByTime(30_000))
    expect(screen.getByText('1m ago')).toBeTruthy()
  })
})
