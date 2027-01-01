import { create } from '@bufbuild/protobuf'
import { act, renderHook } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { useScopedSchema } from '@/components/event-filters/hooks'
import { activeProjectAtom } from '@/data/workspace.atoms'
import '@/lib/well-known-events'
import { fetchFilterSchemaAtom, filterSchemaAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND, TRACKED, TRACKED_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { clearSchemaCache, useGlobalFilterSchema } from './use-global-filter-schema'
import { useUnseen } from './use-unseen'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom({ getFilterSchema }), savedEventsRPCAtom: atom(savedEventsRPC) }
})

const ACME = create(ProjectSchema, { id: 'p1', displayName: 'Acme' })
const GLOBEX = create(ProjectSchema, { id: 'p2', displayName: 'Globex' })

// What each project's server has had by now, with the properties of its events.
let comeIn: Record<string, Record<string, string[]>>
// The list of all names, where the server still has an older copy of it.
let olderList: string[] | undefined
const asked = () => getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind)

let store: ReturnType<typeof createStore>
const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>

// Real time goes by for the answers, and none for the clock that asks.
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 10))
    await vi.dynamicImportSettled()
  })
const wait = async (seconds: number) => {
  act(() => void vi.advanceTimersByTime(seconds * 1000))
  await settle()
}
const readList = () => act(async () => void (await store.set(fetchFilterSchemaAtom)))

const look = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  return settle()
}

type Options = { kinds?: string[]; drawn?: string[]; before?: string[]; answer?: object; loading?: boolean }
const mount = async ({ kinds = ['purchase', 'wishlist_added'], ...rest }: Options = {}) => {
  const onArrival = vi.fn()
  const initialProps: Options = { kinds, ...rest }
  const hook = renderHook(({ kinds: now = kinds, ...props }) => useUnseen(now, { ...props, onArrival }), {
    wrapper,
    initialProps,
  })
  await settle()
  return { ...hook, onArrival }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  clearSchemaCache()
  olderList = undefined
  comeIn = { p1: { purchase: ['coupon'], page_view: [] }, p2: { wishlist_added: [] } }
  getFilterSchema.mockReset().mockImplementation(async ({ eventKind }, { headers }) => {
    const has = comeIn[headers['x-project-id']]
    const names = (!eventKind && olderList) || Object.keys(has)
    return create(GetFilterSchemaResponseSchema, {
      events: names.map(name => ({ name, count: 5n })),
      customPropertyKeys: has[eventKind]?.map(name => ({ name, count: 5n })),
    })
  })
  store = createStore()
  store.set(activeProjectAtom, ACME)
  await readList()
  getFilterSchema.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the events that have not come in', () => {
  it('are those the list of names lacks', async () => {
    const { result } = await mount({ kinds: ['purchase', 'wishlist_added', '', 'refund', 'wishlist_added'] })
    expect(result.current).toEqual(['wishlist_added', 'refund'])
  })

  it('are none while the list is on its way, or where it could not be read', async () => {
    act(() => store.set(filterSchemaAtom, null))
    expect((await mount()).result.current).toEqual([])

    vi.spyOn(console, 'error').mockImplementation(() => {})
    getFilterSchema.mockRejectedValueOnce(new Error('offline'))
    await readList()
    getFilterSchema.mockClear()
    expect((await mount()).result.current).toEqual([])
    await wait(60)
    expect(asked()).toEqual([])
  })

  it('stay while the list of the same project is read again', async () => {
    const { result, onArrival } = await mount()
    let land = (_: unknown) => {}
    getFilterSchema.mockImplementationOnce(() => new Promise(resolve => (land = resolve)))
    act(() => void store.set(fetchFilterSchemaAtom))
    expect(result.current).toEqual(['wishlist_added'])

    const events = [{ name: 'purchase' }, { name: 'wishlist_added' }]
    await act(async () => land(create(GetFilterSchemaResponseSchema, { events })))
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it('stay the same list for as long as they are the same', async () => {
    const { result, rerender } = await mount()
    const before = result.current
    rerender({ kinds: ['wishlist_added', 'page_view'], drawn: [] })
    expect(result.current).toBe(before)
  })
})

describe('asking for them', () => {
  it('happens at once and then every minute, until they are in', async () => {
    const { result, onArrival } = await mount()
    expect(asked()).toEqual(['wishlist_added'])
    await wait(59)
    expect(asked()).toHaveLength(1)
    await wait(1)
    expect(asked()).toHaveLength(2)
    expect(result.current).toEqual(['wishlist_added'])

    comeIn.p1.wishlist_added = ['shelf']
    await wait(60)
    expect(asked()).toHaveLength(3)
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)

    await wait(600)
    expect(asked()).toHaveLength(3)
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it('never happens in a tab nobody looks at, and at once when somebody comes back', async () => {
    await look(true)
    const { result, onArrival } = await mount()
    await wait(3600)
    expect(asked()).toEqual([])
    expect(result.current).toEqual(['wishlist_added'])

    comeIn.p1.wishlist_added = []
    await look(false)
    expect(asked()).toEqual(['wishlist_added'])
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it('is one question a minute, however many places wait for an event', async () => {
    await mount()
    await mount()
    await mount({ kinds: ['wishlist_added'] })
    await wait(60)
    await wait(60)
    expect(asked()).toEqual(['wishlist_added', 'wishlist_added', 'wishlist_added'])
  })

  it('goes on after a question that failed', async () => {
    const { result } = await mount()
    getFilterSchema.mockRejectedValueOnce(new Error('offline'))
    await wait(60)
    expect(result.current).toEqual(['wishlist_added'])
    comeIn.p1.wishlist_added = []
    await wait(60)
    expect(result.current).toEqual([])
  })

  it('ends with the page', async () => {
    const { unmount } = await mount()
    unmount()
    await wait(120)
    await look(false)
    expect(asked()).toHaveLength(1)
  })
})

describe('a saved event', () => {
  const LISTED = create(ListResponseSchema, { savedEvents: [SIGNED_UP, TRACKED, OLD_TRIAL] })
  beforeEach(() => savedEventsRPC.list.mockReset().mockResolvedValue(LISTED))

  it('is asked for by its events, and is in as soon as one of them is', async () => {
    const { result, onArrival } = await mount({ kinds: ['purchase', TRACKED_KIND] })
    expect(result.current).toEqual([TRACKED_KIND])
    expect(asked()).toEqual(['order_tracked', 'parcel_opened'])

    comeIn.p1.parcel_opened = []
    await wait(60)
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
    await wait(300)
    expect(asked()).toHaveLength(4)
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['one of its events is in', SIGNED_UP_KIND],
    ['it was deleted', OLD_TRIAL_KIND],
    ['the project has none of that id', '@d5l0a1b2c3d4e5f6g7zz'],
  ])('is not missing where %s', async (_, kind) => {
    const { result } = await mount({ kinds: [kind] })
    expect(result.current).toEqual([])
    expect(asked()).toEqual([])
  })

  it('is not missing either while nobody knows its events', async () => {
    let land = () => {}
    savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(LISTED))))
    const { result, onArrival } = await mount({ kinds: [TRACKED_KIND] })
    expect(result.current).toEqual([])
    await act(async () => land())
    expect(result.current).toEqual([TRACKED_KIND])
    expect(onArrival).not.toHaveBeenCalled()
  })

  it('is asked about by nobody who has none', async () => {
    await mount()
    expect(savedEventsRPC.list).not.toHaveBeenCalled()
  })
})

describe('an event that has come in', () => {
  it('stays in for a later copy of the list that still lacks it', async () => {
    const { result, onArrival } = await mount()
    comeIn.p1.wishlist_added = []
    await wait(60)
    olderList = ['purchase', 'page_view']
    await readList()
    expect(store.get(filterSchemaAtom)?.events.map(({ name }) => name)).toEqual([...olderList, 'wishlist_added'])
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it('is one that the list has after it was read again, and not one that is gone while it is', async () => {
    const { result, onArrival } = await mount()
    act(() => store.set(filterSchemaAtom, null))
    expect(result.current).toEqual([])
    await readList()
    expect(result.current).toEqual(['wishlist_added'])
    expect(onArrival).not.toHaveBeenCalled()

    comeIn.p1.wishlist_added = []
    await readList()
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  // The page's answer was made before it, and another one takes a while.
  it('is missing from the page until the next answer is there', async () => {
    const { result, rerender, onArrival } = await mount({ answer: {} })
    comeIn.p1.wishlist_added = []
    await wait(60)
    expect(onArrival).toHaveBeenCalledTimes(1)
    expect(result.current).toEqual(['wishlist_added'])
    await wait(600)
    expect(asked()).toHaveLength(2)

    rerender({ answer: {} })
    expect(result.current).toEqual([])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  // A page that says nothing of a failure leaves nobody to ask again.
  it('leads to another answer again a minute after that one failed', async () => {
    const answer = {}
    const { rerender, onArrival } = await mount({ answer, loading: false })
    comeIn.p1.wishlist_added = []
    await wait(60)
    expect(onArrival).toHaveBeenCalledTimes(1)
    // It can take longer than a minute.
    rerender({ answer, loading: true })
    await wait(300)
    expect(onArrival).toHaveBeenCalledTimes(1)

    rerender({ answer, loading: false })
    await wait(59)
    expect(onArrival).toHaveBeenCalledTimes(1)
    await wait(1)
    expect(onArrival).toHaveBeenCalledTimes(2)
    await look(true)
    await wait(300)
    expect(onArrival).toHaveBeenCalledTimes(2)
    await look(false)
    expect(onArrival).toHaveBeenCalledTimes(3)

    rerender({ answer: {}, loading: false })
    await wait(300)
    expect(onArrival).toHaveBeenCalledTimes(3)
  })

  it('is not one that the page no longer has', async () => {
    const { rerender, onArrival } = await mount()
    rerender({ kinds: ['purchase'] })
    comeIn.p1.wishlist_added = []
    await readList()
    expect(onArrival).not.toHaveBeenCalled()
  })

  // A chart can have it a few minutes before the list of names does.
  it('needs no word where the chart already shows it, but is still asked for', async () => {
    const { result, rerender, onArrival } = await mount()
    rerender({ drawn: ['wishlist_added'] })
    expect(result.current).toEqual([])
    await wait(60)
    expect(asked()).toHaveLength(2)

    comeIn.p1.wishlist_added = []
    await wait(60)
    await wait(60)
    expect(asked()).toHaveLength(3)
    expect(onArrival).not.toHaveBeenCalled()
  })

  // As another period shows, which is read again together with the page's own answer.
  it('needs no word where it was in before, and still leads to another answer', async () => {
    const answer = {}
    const { result, rerender, onArrival } = await mount({ answer })
    expect(result.current).toEqual(['wishlist_added'])
    rerender({ answer, before: ['wishlist_added'] })
    expect(result.current).toEqual([])

    comeIn.p1.wishlist_added = []
    await wait(60)
    expect(onArrival).toHaveBeenCalledTimes(1)
    rerender({ answer })
    expect(result.current).toEqual([])
    await wait(600)
    expect(onArrival).toHaveBeenCalledTimes(1)
  })

  it('neither counts for another project nor takes anything from it, however late its answer is', async () => {
    const { result, onArrival } = await mount()
    let land = (_: unknown) => {}
    getFilterSchema.mockImplementationOnce(() => new Promise(resolve => (land = resolve)))
    await wait(60)
    act(() => store.set(activeProjectAtom, GLOBEX))
    comeIn.p2 = { page_view: [] }
    await readList()
    expect(result.current).toEqual(['purchase', 'wishlist_added'])
    comeIn.p2.purchase = []
    await wait(60)
    expect(result.current).toEqual(['wishlist_added'])

    await act(async () => land(create(GetFilterSchemaResponseSchema, { events: [{ name: 'wishlist_added' }] })))
    expect(store.get(filterSchemaAtom)?.events.map(({ name }) => name)).toEqual(['page_view', 'purchase'])
    expect(result.current).toEqual(['wishlist_added'])
    expect(onArrival).toHaveBeenCalledTimes(1)
  })
})

describe('the properties of an event that has come in', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['was asked for', () => wait(60)],
    ['is in the list as that is read again', readList],
    [
      'is in the first list that is read',
      () => {
        act(() => store.set(filterSchemaAtom, null))
        return readList()
      },
    ],
  ])('are read again by everyone who shows them, once it %s', async (_, comesIn) => {
    const row = renderHook(() => useScopedSchema('wishlist_added'), { wrapper })
    const chart = renderHook(
      () => useGlobalFilterSchema({ baseSchema: null, baseSchemaError: null, selectedEventKinds: ['wishlist_added'] }),
      { wrapper },
    )
    await mount()
    const names = (schema: { customPropertyKeys: { name: string }[] } | null) =>
      schema?.customPropertyKeys.map(({ name }) => name)
    expect(names(row.result.current.schema)).toContain('productId')
    expect(names(chart.result.current.schema)).toContain('productId')
    expect(asked()).toEqual(['wishlist_added'])

    comeIn.p1.wishlist_added = ['shelf']
    await comesIn()
    await settle()
    expect(names(row.result.current.schema)).toEqual(['shelf'])
    expect(names(chart.result.current.schema)).toEqual(['shelf'])
    expect(asked().filter(kind => kind === 'wishlist_added')).toHaveLength(2)
  })
})
