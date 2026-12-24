import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { GetProfileSessionsResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { refusedBecause } from '@/test/rpc-errors'

const { getProfileSessions, params } = vi.hoisted(() => ({
  getProfileSessions: vi.fn(),
  params: { profileId: 'user-1' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getProfileSessions }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  const activeProjectAtom = atom({ id: 'p1', displayName: 'Test' })
  const projectHeaderAtom = atom(get => ({ 'x-project-id': get(activeProjectAtom).id }))
  return { ...actual, activeProjectAtom, projectHeaderAtom }
})

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: params.profileId }) }))

const ProfileSessions = (await import('./index.page')).default

const answer = (...counts: number[]) =>
  create(GetProfileSessionsResponseSchema, {
    sessions: counts.map(count => ({ sessionId: `session-${count}`, eventCount: BigInt(count) })),
  })

let land = (_: ReturnType<typeof answer>) => {}
let fail = (_: Error) => {}

const visit = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(
      <Provider store={store}>
        <ProfileSessions />
      </Provider>,
    ).unmount
  })
  return { store, unmount }
}

const visited = async () => {
  const { store, unmount } = await visit()
  await act(async () => land(answer(263)))
  unmount()
  return store
}

beforeEach(() => {
  params.profileId = 'user-1'
  getProfileSessions.mockReset().mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        land = resolve
        fail = reject
      }),
  )
})

describe("a person's sessions", () => {
  it('draws its headings before the first answer, and never says there are none', async () => {
    await visit()
    expect(screen.getByText('Duration')).toBeTruthy()
    expect(screen.queryByText(/No sessions yet/)).toBeNull()
    await act(async () => land(answer()))
    expect(screen.getByText(/No sessions yet/)).toBeTruthy()
  })

  it('starts a return visit from the rows it had', async () => {
    const store = await visited()
    await visit(store)
    expect(screen.getByText('263')).toBeTruthy()

    await act(async () => land(answer(264)))
    expect(screen.getByText('264')).toBeTruthy()
    expect(screen.queryByText('263')).toBeNull()
  })

  it('keeps those rows when asking again fails, and says so above them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = await visited()
    await visit(store)
    await act(async () => fail(new Error('down')))
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry.compareDocumentPosition(screen.getByText('263')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('starts over when the server refuses the next page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await visit()
    await act(async () => land({ ...answer(263), nextPageToken: 'more' }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more sessions' })))
    await act(async () => fail(refusedBecause('INVALID_PAGE_TOKEN')))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(getProfileSessions.mock.lastCall![0].pageToken).toBe('')
  })

  it("never starts from another project's rows", async () => {
    const store = await visited()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    await visit(store)
    expect(screen.queryByText('263')).toBeNull()
  })

  it('never starts from rows in another order', async () => {
    const { store, unmount } = await visit()
    await act(async () => land(answer(1)))
    await act(async () => void fireEvent.click(screen.getByText('Duration')))
    await act(async () => land(answer(263)))
    unmount()
    await visit(store)
    expect(screen.queryByText('263')).toBeNull()
  })

  it("never starts from another person's rows", async () => {
    const store = await visited()
    params.profileId = 'user-2'
    await visit(store)
    expect(screen.queryByText('263')).toBeNull()
  })
})
