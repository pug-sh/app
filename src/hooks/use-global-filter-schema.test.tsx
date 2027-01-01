import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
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

    // A funnel's split goes by a step whose events have the property.
    it('are what any of its events has for whoever asks about it alone', async () => {
      savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
      const result = draw('product_viewed', savedKind(SEEN))
      await waitFor(() => expect(result.current.schemaOf('product_viewed')).toBeDefined())
      expect(names(result.current.schemaOf(savedKind(SEEN))?.customPropertyKeys)).toEqual(['productId', 'coupon'])
      expect(names(result.current.schemaOf('product_viewed')?.customPropertyKeys)).toEqual(['productId'])
    })

    it('are unknown for them while those of one of its events are', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
      getFilterSchema.mockImplementation(async ({ eventKind }) => {
        if (eventKind === 'purchase') throw new Error('unavailable')
        return answer(eventKind)
      })
      const result = draw(savedKind(SEEN))
      await waitFor(() => expect(result.current.schemaOf('product_viewed')).toBeDefined())
      expect(result.current.schemaOf(savedKind(SEEN))).toBeUndefined()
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

// A funnel can be split by a property that only one of its steps has.
describe('what any of its events has', () => {
  const keys = (of: Record<string, number>) =>
    Object.entries(of).map(([name, count]) => ({ name, count: BigInt(count) }))
  const sent = (own: Record<string, number>, auto: Record<string, number> = {}) =>
    create(GetFilterSchemaResponseSchema, {
      events: ['added', 'started', 'paid'].map(name => ({ name })),
      customPropertyKeys: keys(own),
      autoPropertyKeys: keys(auto),
    })
  const SENT: Record<string, GetFilterSchemaResponse> = {
    added: sent({ product_id: 90, cart_id: 60 }, { $country: 90 }),
    started: sent({ cart_id: 50, payment_method: 50 }, { $country: 50 }),
    paid: sent({ order_id: 30, payment_method: 30 }, { $country: 30, $city: 9 }),
  }
  const ALL = sent({ plan: 1 })

  const open = (first: string[]) =>
    renderHook(
      ({ kinds }) => useGlobalFilterSchema({ baseSchema: ALL, baseSchemaError: null, selectedEventKinds: kinds }),
      { initialProps: { kinds: first } },
    )
  const counted = (schema: GetFilterSchemaResponse | null) =>
    schema && [...schema.autoPropertyKeys, ...schema.customPropertyKeys].map(({ name, count }) => [name, Number(count)])

  beforeEach(() => {
    getFilterSchema.mockImplementation(async ({ eventKind }) => SENT[eventKind] ?? sent({}))
  })

  it('is listed apart from what all of them have, the most sent first', async () => {
    const { result } = open(['added', 'started', 'paid'])
    await waitFor(() => expect(counted(result.current.schema)).toEqual([['$country', 90]]))
    expect(counted(result.current.anySchema)).toEqual([
      ['$country', 170],
      ['$city', 9],
      ['cart_id', 110],
      ['product_id', 90],
      ['payment_method', 80],
      ['order_id', 30],
    ])
  })

  it('is the same list for one event, and for none', async () => {
    const { result, rerender } = open(['paid'])
    await waitFor(() => expect(counted(result.current.anySchema)).toEqual(counted(SENT.paid)))
    expect(result.current.schema).toEqual(result.current.anySchema)
    rerender({ kinds: [] })
    expect(counted(result.current.anySchema)).toEqual([['plan', 1]])
  })

  it('is what Pug knows beforehand only where none of them has come in', async () => {
    const { result, rerender } = open(['paid', 'wishlist_added'])
    await waitFor(() => expect(result.current.schemaOf('wishlist_added')?.unseen).toBe(true))
    expect(counted(result.current.anySchema)).toEqual(counted(SENT.paid))
    rerender({ kinds: ['add_to_cart', 'wishlist_added'] })
    await waitFor(() => expect(result.current.anySchema?.unseen).toBe(true))
    // Only the second has it.
    expect(names(result.current.anySchema?.customPropertyKeys)).toContain('wishlistId')
    expect(names(result.current.schema?.customPropertyKeys)).not.toContain('wishlistId')
  })

  it('is known of one while those of another load', async () => {
    const { result, rerender } = open(['added'])
    expect(result.current.schemaOf('added')).toBeUndefined()
    await waitFor(() => expect(result.current.schemaOf('added')).toBe(SENT.added))
    expect(result.current.schemaOf('paid')).toBeUndefined()

    getFilterSchema.mockReturnValue(new Promise(() => {}))
    rerender({ kinds: ['added', 'paid'] })
    expect(result.current.schemaOf('added')).toBe(SENT.added)
    expect(result.current.schemaOf('paid')).toBeUndefined()
    // The lists would say that the new one has all that the others have.
    expect(result.current.kindSchemas).toBeNull()
  })

  // They are read in the order of the alphabet, so the failed one is between the other two.
  it('is known of those that were read where another could not be', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    getFilterSchema.mockImplementation(async ({ eventKind }) => {
      if (eventKind === 'paid') throw new Error('unavailable')
      return SENT[eventKind]
    })
    const { result } = open(['added', 'started', 'paid'])
    await waitFor(() => expect(result.current.schemaOf('started')).toBe(SENT.started))
    expect(result.current.schemaOf('added')).toBe(SENT.added)
    expect(result.current.schemaOf('paid')).toBeUndefined()
  })

  // As a dashboard does and the settings of its tile.
  it('says once that one could not be read, where two ask', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    getFilterSchema.mockImplementation(async ({ eventKind }) => {
      if (eventKind === 'paid') throw new Error('unavailable')
      return SENT[eventKind]
    })
    render(<Toaster />)
    open(['added', 'paid'])
    open(['added', 'paid'])
    const SAYS = 'Filter schemas failed for: paid. Filter properties may be incomplete.'
    await screen.findAllByText(SAYS)
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(screen.getAllByText(SAYS)).toHaveLength(1)
  })
})
