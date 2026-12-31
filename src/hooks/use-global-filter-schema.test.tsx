import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { savedKind } from '@/lib/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom({ getFilterSchema }), savedEventsRPCAtom: atom(savedEventsRPC) }
})
vi.mock('@/data/workspace.atoms', async () => {
  const { atom } = await import('jotai')
  return { activeProjectAtom: atom({ id: 'p1' }), projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})

const { clearSchemaCache, fetchSchemaForKind, useGlobalFilterSchema } = await import('./use-global-filter-schema')

const HEADERS = { 'x-project-id': 'p1' }
const NAMES = [{ name: 'purchase' }, { name: 'product_viewed' }]
const OWN = new Map([
  ['purchase', ['productId', 'coupon']],
  ['product_viewed', ['productId']],
])

type Answer = MessageInitShape<typeof GetFilterSchemaResponseSchema>
// The server lists Pug's own properties for every event, and the names with every answer.
const answer = (kind: string, more: Answer = {}) =>
  create(GetFilterSchemaResponseSchema, {
    events: NAMES,
    autoPropertyKeys: [{ name: '$country' }],
    customPropertyKeys: OWN.get(kind)?.map(name => ({ name, count: 4n })),
    ...more,
  })

const ask = (kind: string) => fetchSchemaForKind(kind, { getFilterSchema }, HEADERS)
const names = (keys: { name: string }[] = []) => keys.map(({ name }) => name)

beforeEach(() => {
  clearSchemaCache()
  getFilterSchema.mockReset().mockImplementation(async ({ eventKind }: { eventKind: string }) => answer(eventKind))
})
afterEach(() => void vi.useRealTimers())

describe("an event's properties", () => {
  it('are those that Pug knows beforehand while a standard event has not come in', async () => {
    const schema = await ask('wishlist_added')
    expect(schema.unseen).toBe(true)
    expect(names(schema.autoPropertyKeys)).toEqual(['$country'])
    expect(schema.customPropertyKeys.map(({ name, count, valueType }) => [name, count, valueType])).toEqual([
      ['productId', 0n, PropertyValueType.STRING],
      ['wishlistId', 0n, PropertyValueType.STRING],
      ['price', 0n, PropertyValueType.FLOAT],
      ['currency', 0n, PropertyValueType.STRING],
      ['category', 0n, PropertyValueType.STRING],
      ['brand', 0n, PropertyValueType.STRING],
      ['productName', 0n, PropertyValueType.STRING],
    ])
  })

  it.each(['loyalty_card_opened', 'constructor'])('are none of its own while %s has not come in', async kind => {
    expect(await ask(kind)).toMatchObject({ unseen: true, customPropertyKeys: [] })
  })

  it('are what the server has of an event that comes in, and of all events together', async () => {
    const purchase = answer('purchase')
    getFilterSchema.mockResolvedValue(purchase)
    expect(await ask('purchase')).toBe(purchase)
    expect(await ask('')).toBe(purchase)
  })

  // The names and the properties are two reads, and the event can come in between them.
  it("are the server's where it has some, though the name is missing", async () => {
    getFilterSchema.mockResolvedValue(answer('wishlist_added', { customPropertyKeys: [{ name: 'shelf', count: 1n }] }))
    const schema = await ask('wishlist_added')
    expect(names(schema.customPropertyKeys)).toEqual(['shelf'])
    expect(schema.unseen).toBeFalsy()
  })

  it('are left as they are where the list of names is cut off', async () => {
    const events = Array.from({ length: 1000 }, (_, i) => ({ name: `event_${i}` }))
    getFilterSchema.mockResolvedValue(answer('wishlist_added', { events }))
    expect(await ask('wishlist_added')).toMatchObject({ customPropertyKeys: [] })
    expect((await ask('wishlist_added')).unseen).toBeFalsy()
  })

  it('are asked for again after a minute until the event has come in, and then after five', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await Promise.all([ask('wishlist_added'), ask('purchase')])
    const asked = () => getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind)
    vi.setSystemTime(Date.now() + 50_000)
    await Promise.all([ask('wishlist_added'), ask('purchase')])
    expect(asked()).toEqual(['wishlist_added', 'purchase'])

    vi.setSystemTime(Date.now() + 10_000)
    getFilterSchema.mockResolvedValue(answer('', { events: [...NAMES, { name: 'wishlist_added' }] }))
    await Promise.all([ask('wishlist_added'), ask('purchase')])
    expect(asked()).toEqual(['wishlist_added', 'purchase', 'wishlist_added'])

    vi.setSystemTime(Date.now() + 60_000)
    await ask('wishlist_added')
    expect(asked()).toHaveLength(3)
  })

  // Whoever waits for the event asks this way, and learns from the names that it is in.
  it('are asked for again after a minute where the server has some and the name is still missing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    getFilterSchema.mockResolvedValue(answer('wishlist_added', { customPropertyKeys: [{ name: 'shelf', count: 1n }] }))
    await ask('wishlist_added')
    vi.setSystemTime(Date.now() + 60_000)
    await ask('wishlist_added')
    expect(getFilterSchema).toHaveBeenCalledTimes(2)
  })
})

describe("a whole chart's properties", () => {
  const offered = async (...kinds: string[]) => {
    const { result } = renderHook(() =>
      useGlobalFilterSchema({ baseSchema: null, baseSchemaError: null, selectedEventKinds: kinds }),
    )
    await waitFor(() => expect(result.current.schema).not.toBeNull())
    return result.current
  }

  it.each([
    ['one', ['purchase', 'wishlist_added'], ['productId', 'coupon']],
    ['one of their own', ['loyalty_card_opened', 'purchase'], ['productId', 'coupon']],
    ['one beside two', ['product_viewed', 'purchase', 'wishlist_added'], ['productId']],
  ])('are not narrowed by an event that has not come in: %s', async (_, kinds, expected) => {
    const { schema } = await offered(...kinds)
    expect(names(schema?.customPropertyKeys)).toEqual(expected)
    expect(schema?.unseen).toBeFalsy()
  })

  it('are those of such events where the chart has no other', async () => {
    const { schema } = await offered('add_to_cart', 'wishlist_added')
    expect(schema?.unseen).toBe(true)
    expect(names(schema?.customPropertyKeys)).toEqual([
      'productId',
      'price',
      'currency',
      'category',
      'brand',
      'productName',
    ])
  })

  // A funnel counts once per property only where each of its steps has it.
  it('are still told apart by event', async () => {
    const { kindSchemas } = await offered('purchase', 'wishlist_added')
    expect(kindSchemas?.map(({ unseen }) => !!unseen)).toEqual([false, true])
  })

  describe('with a saved event', () => {
    const SEEN = create(SavedEventSchema, {
      id: 'd5l0a1b2c3d4e5f6g7ha',
      displayName: 'Seen or bought',
      events: [{ kind: 'product_viewed' }, { kind: 'purchase' }],
    })
    const LISTED = create(ListResponseSchema, { savedEvents: [SEEN] })
    const draw = (...kinds: string[]) => {
      const store = createStore()
      const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
      return renderHook(
        () => useGlobalFilterSchema({ baseSchema: null, baseSchemaError: null, selectedEventKinds: kinds }),
        { wrapper },
      ).result
    }

    it('are those that each of its events has', async () => {
      savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
      const result = draw(savedKind(SEEN))
      await waitFor(() => expect(names(result.current.schema?.customPropertyKeys)).toEqual(['productId']))
      expect(result.current.kindSchemas).toHaveLength(2)
      expect(getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind)).toEqual(['product_viewed', 'purchase'])
    })

    it('are told by event only once its events are known', async () => {
      let land = () => {}
      savedEventsRPC.list.mockReset().mockReturnValue(new Promise(resolve => (land = () => resolve(LISTED))))
      const result = draw('purchase', savedKind(SEEN))
      await waitFor(() => expect(result.current.schema).not.toBeNull())
      expect(result.current.kindSchemas).toBeNull()

      await act(async () => land())
      await waitFor(() => expect(result.current.kindSchemas).toHaveLength(2))
    })

    it('say so where its events cannot be read', async () => {
      vi.spyOn(console, 'error').mockImplementationOnce(() => {})
      savedEventsRPC.list.mockReset().mockRejectedValue(new Error('down'))
      const result = draw(savedKind(SEEN))
      await waitFor(() => expect(result.current.kindError).toBe('Failed to load filter schema'))
      expect(result.current.kindSchemas).toBeNull()
    })
  })
})
