import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { ensureSavedEventsAtom, savedEventsAtom } from './saved-events.atoms'
import { activeProjectAtom } from './workspace.atoms'

const list = vi.hoisted(() => vi.fn())

vi.mock('@/api/rpc', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/api/rpc')>()),
    savedEventsRPCAtom: atom({ list }),
  }
})

const savedEvent = (id: string, displayName: string) =>
  create(SavedEventSchema, { id, displayName, events: [{ kind: 'account_created' }], etag: '1' })
const signedUp = savedEvent('a', 'Signed up')
const asked = savedEvent('b', 'Asked for a demo')
const gone = create(SavedEventSchema, {
  id: 'z',
  displayName: 'Old one',
  deleteTime: timestampFromDate(new Date('2026-12-01T00:00:00Z')),
})
const answer = (...savedEvents: (typeof signedUp)[]) => create(ListResponseSchema, { savedEvents })
const MINUTE = 60_000

const opened = (id = 'p1') => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id }))
  return store
}
const loaded = async (...savedEvents: (typeof signedUp)[]) => {
  const store = opened()
  list.mockResolvedValue(answer(...savedEvents))
  await store.set(ensureSavedEventsAtom)
  return store
}
const names = (store: ReturnType<typeof createStore>) =>
  store
    .get(savedEventsAtom)
    ?.events?.map(({ displayName, deleteTime }) => (deleteTime ? `(${displayName})` : displayName))

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z') })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe("a project's saved events", () => {
  it('are asked for with the deleted ones, whose names a chart still says', async () => {
    const store = await loaded(asked, signedUp, gone)
    expect(names(store)).toEqual(['Asked for a demo', 'Signed up', '(Old one)'])
    expect(list).toHaveBeenCalledWith({ showDeleted: true }, { headers: { 'x-project-id': 'p1' } })
  })

  it('are asked for once by all that need them, and again a minute later, when others may have changed them', async () => {
    const store = opened()
    list.mockResolvedValue(answer(signedUp))
    await Promise.all([store.set(ensureSavedEventsAtom), store.set(ensureSavedEventsAtom)])
    await store.set(ensureSavedEventsAtom)
    expect(list).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(MINUTE)
    list.mockResolvedValue(answer(asked, signedUp))
    const reading = store.set(ensureSavedEventsAtom)
    expect(names(store)).toEqual(['Signed up'])
    await reading
    expect(names(store)).toEqual(['Asked for a demo', 'Signed up'])
  })

  it("are never another project's, whichever answer lands last", async () => {
    const store = await loaded(signedUp)
    vi.advanceTimersByTime(MINUTE)
    let land = (_: ReturnType<typeof answer>) => {}
    list.mockReturnValueOnce(new Promise(resolve => (land = resolve))).mockResolvedValueOnce(answer(asked))
    const again = store.set(ensureSavedEventsAtom)
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    expect(store.get(savedEventsAtom)).toBeNull()
    await store.set(ensureSavedEventsAtom)
    land(answer(signedUp))
    await again
    expect(names(store)).toEqual(['Asked for a demo'])
  })

  it("are never another project's where a request fails once that one is open again", async () => {
    const store = await loaded(signedUp)
    let fail = () => {}
    const down = new ConnectError('down', Code.Unavailable)
    list.mockReturnValueOnce(new Promise((_, reject) => (fail = () => reject(down))))
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    const reading = store.set(ensureSavedEventsAtom)
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1' }))
    fail()
    await reading
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    expect(store.get(savedEventsAtom)).toMatchObject({ events: null, failed: true })
  })

  it('are none that this server knows, without an error, where it is too old for them', async () => {
    const store = opened()
    list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    await store.set(ensureSavedEventsAtom)
    expect(store.get(savedEventsAtom)).toMatchObject({ events: null, available: false, failed: false })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('are asked for again by the next page after a failure, and stay up meanwhile', async () => {
    const store = await loaded(signedUp)
    vi.advanceTimersByTime(MINUTE)
    list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await store.set(ensureSavedEventsAtom)
    expect(store.get(savedEventsAtom)).toMatchObject({ available: true, failed: true })
    expect(names(store)).toEqual(['Signed up'])

    list.mockResolvedValue(answer(signedUp, asked))
    await store.set(ensureSavedEventsAtom)
    expect(store.get(savedEventsAtom)?.failed).toBe(false)
  })
})
