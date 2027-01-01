import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { refusedBecause } from '@/test/rpc-errors'
import {
  createSavedEventAtom,
  deleteSavedEventAtom,
  ensureSavedEventsAtom,
  savedEventsAtom,
  updateSavedEventAtom,
} from './saved-events.atoms'
import { activeProjectAtom } from './workspace.atoms'

const { list, add, update, remove, trackFeature } = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  trackFeature: vi.fn(),
}))

vi.mock('@/api/rpc', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/api/rpc')>()),
    savedEventsRPCAtom: atom({ list, create: add, update, delete: remove }),
  }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))

const savedEvent = (id: string, displayName: string, more = {}) =>
  create(SavedEventSchema, { id, displayName, events: [{ kind: displayName.toLowerCase() }], etag: '1', ...more })
const signedUp = savedEvent('a', 'Signed up', { tileCount: 3, linkCount: 1 })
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

describe('a change to them', () => {
  const never = () => new Promise<never>(() => {})
  const fields = { displayName: 'Bought', events: [{ kind: 'purchase' }] }

  it('is in the list as soon as the server took it, whatever becomes of reading them again', async () => {
    const store = await loaded(asked, signedUp, gone)
    list.mockImplementation(never)
    add.mockResolvedValue({ savedEvent: savedEvent('c', 'Bought') })

    expect(await store.set(createSavedEventAtom, fields)).toMatchObject({ id: 'c' })
    expect(add).toHaveBeenCalledWith(fields, { headers: { 'x-project-id': 'p1' } })
    expect(names(store)).toEqual(['Asked for a demo', 'Bought', 'Signed up', '(Old one)'])
  })

  it('sends only what changed, and keeps what only the list counts', async () => {
    const store = await loaded(asked, signedUp)
    list.mockImplementation(never)
    update.mockResolvedValue({ savedEvent: savedEvent('a', 'Registered', { etag: '2' }) })

    await store.set(updateSavedEventAtom, signedUp, { displayName: 'Registered' })
    expect(update.mock.calls[0][0]).toEqual({ id: 'a', etag: '1', displayName: 'Registered' })
    expect(store.get(savedEventsAtom)?.events?.[1]).toMatchObject({ etag: '2', tileCount: 3, linkCount: 1 })
  })

  it('leaves the name of a deleted one, by which its charts say what they lack', async () => {
    const store = await loaded(asked, signedUp)
    list.mockImplementation(never)
    remove.mockResolvedValue({})

    await store.set(deleteSavedEventAtom, asked)
    expect(remove.mock.calls[0][0]).toEqual({ id: 'b', etag: '1' })
    expect(names(store)).toEqual(['Signed up', '(Asked for a demo)'])
    expect(store.get(savedEventsAtom)?.events?.[1].events).toEqual([])
  })

  it('throws a refusal once the list is there again, since somebody else can have changed it', async () => {
    const store = await loaded(asked, signedUp)
    const refusal = refusedBecause('SAVED_EVENT_CHANGED', Code.Aborted)
    update.mockRejectedValue(refusal)
    let land = (_: ReturnType<typeof answer>) => {}
    list.mockReturnValue(new Promise(resolve => (land = resolve)))

    const refused = vi.fn()
    const saving = store.set(updateSavedEventAtom, signedUp, { displayName: 'Registered' }).catch(refused)
    await vi.advanceTimersByTimeAsync(0)
    expect(refused).not.toHaveBeenCalled()

    land(answer(asked, savedEvent('a', 'Joined', { etag: '5' })))
    await saving
    expect(refused).toHaveBeenCalledWith(refusal)
    expect(names(store)).toEqual(['Asked for a demo', 'Joined'])
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('stays out of the project that is open by then', async () => {
    const store = await loaded(signedUp)
    let land = (_: object) => {}
    add.mockReturnValue(new Promise(resolve => (land = resolve)))
    const saving = store.set(createSavedEventAtom, fields)
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    list.mockClear()
    list.mockResolvedValue(answer(asked))
    await store.set(ensureSavedEventsAtom)
    land({ savedEvent: savedEvent('c', 'Bought') })
    await saving
    expect(names(store)).toEqual(['Asked for a demo'])
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('is counted without its name', async () => {
    const store = await loaded(signedUp)
    add.mockResolvedValue({ savedEvent: savedEvent('c', 'Bought') })
    update.mockResolvedValue({ savedEvent: signedUp })
    remove.mockResolvedValue({})
    await store.set(createSavedEventAtom, fields)
    await store.set(updateSavedEventAtom, signedUp, { displayName: 'Bought twice' })
    await store.set(deleteSavedEventAtom, signedUp)
    expect(trackFeature.mock.calls.map(([{ featureId }]) => featureId)).toEqual([
      'saved_events.create',
      'saved_events.change',
      'saved_events.delete',
    ])
    expect(JSON.stringify(trackFeature.mock.calls)).not.toMatch(/bought|purchase|signed/i)
  })
})
