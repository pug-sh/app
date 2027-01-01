import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'

const { getSchema } = vi.hoisted(() => ({ getSchema: vi.fn() }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom({ getFilterSchema: getSchema }), savedEventsRPCAtom: atom(savedEventsRPC) }
})
vi.mock('@/data/workspace.atoms', async () => {
  const { atom } = await import('jotai')
  return { projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectAtom: atom({ id: 'p1' }) }
})
// The real builder lists properties only inside its open popover; render them flat to assert on.
vi.mock('@/components/event-filters/filter-builder', () => ({
  FilterBuilder: ({
    schema,
    visitsOf,
    onOpen,
    disabled,
  }: {
    schema: { customPropertyKeys: { name: string }[] } | null
    visitsOf?: { autoPropertyKeys: { name: string }[] } | null
    onOpen: () => void
    disabled?: { reason: string }
  }) => {
    if (disabled) return <span title={disabled.reason}>Filter</span>
    if (schema) {
      return (
        <>
          <div data-testid="available">{schema.customPropertyKeys.map(key => key.name).join(',')}</div>
          <div data-testid="of visits">{visitsOf?.autoPropertyKeys.map(key => key.name).join(',')}</div>
        </>
      )
    }
    return (
      <button type="button" onClick={onOpen}>
        Add filter
      </button>
    )
  },
}))

const { DashboardFilterBar } = await import('./dashboard-filter-bar')
const { askForEventsAtom } = await import('../events/filter-schema.atoms')
const eventTile = create(DashboardTileSchema, {
  content: {
    case: 'insight',
    value: { spec: { events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }] } },
  },
})
const unscopedTile = create(DashboardTileSchema, { content: { case: 'insight', value: { spec: { topK: {} } } } })
const base = create(GetFilterSchemaResponseSchema)
const scoped = create(GetFilterSchemaResponseSchema, { customPropertyKeys: [{ name: 'shared' }] })

const openPicker = () => fireEvent.click(screen.getByText('Add filter'))

beforeEach(() => {
  clearSchemaCache()
  getSchema.mockReset()
})
afterEach(() => void vi.useRealTimers())

describe('dashboard shared filter loading', () => {
  it('asks for no schema until the picker opens', async () => {
    getSchema.mockImplementation(({ eventKind }: { eventKind: string }) => Promise.resolve(eventKind ? scoped : base))
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    await act(async () => {})
    expect(getSchema).not.toHaveBeenCalled()
    openPicker()
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
  })

  // The events of its charts needn't have a page.
  it('offers visits by what the whole project sends', async () => {
    const website = create(GetFilterSchemaResponseSchema, { autoPropertyKeys: [{ name: '$pathname' }] })
    getSchema.mockImplementation(({ eventKind }: { eventKind: string }) =>
      Promise.resolve(eventKind ? scoped : website),
    )
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    openPicker()
    await waitFor(() => expect(screen.getByTestId('of visits').textContent).toBe('$pathname'))
    expect(screen.getByTestId('available').textContent).toBe('shared')
  })

  it('offers what an event that has not come in may lack, until it is in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const store = createStore()
    const has: Record<string, string[]> = { signup: ['shared', 'plan'] }
    getSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
      create(GetFilterSchemaResponseSchema, {
        events: Object.keys(has).map(name => ({ name })),
        customPropertyKeys: has[eventKind]?.map(name => ({ name })),
      }),
    )
    render(
      <Provider store={store}>
        <DashboardFilterBar tiles={[eventTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    openPicker()
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared,plan'))

    has.purchase = ['shared']
    vi.setSystemTime(Date.now() + 60_000)
    await act(async () => void (await store.set(askForEventsAtom, ['purchase'])))
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
  })

  it('waits for every event schema and offers no partial intersection on failure, then retries', async () => {
    let rejectPurchase = (_reason: Error) => {}
    getSchema.mockImplementation(({ eventKind }: { eventKind: string }) => {
      if (!eventKind) return Promise.resolve(base)
      if (eventKind === 'signup') return Promise.resolve(scoped)
      return new Promise((_, reject) => {
        rejectPurchase = reject
      })
    })
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    openPicker()
    await waitFor(() => expect(getSchema).toHaveBeenCalledTimes(3))
    expect(screen.queryByTestId('available')).toBeNull()
    await act(async () => rejectPurchase(new Error('unavailable')))
    expect(screen.queryByTestId('available')).toBeNull()
    getSchema.mockResolvedValue(scoped)
    fireEvent.click(screen.getByText('Could not load filters. Retry'))
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
  })

  it('makes no request per project event for an unscoped tile', async () => {
    const events = Array.from({ length: 40 }, (_, i) => ({ name: `event_${i}` }))
    getSchema.mockImplementation(({ eventKind }: { eventKind: string }) =>
      Promise.resolve(eventKind ? scoped : create(GetFilterSchemaResponseSchema, { events })),
    )
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile, unscopedTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    openPicker()
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
    expect(getSchema.mock.calls.map(([request]) => request.eventKind).sort()).toEqual(['', 'purchase', 'signup'])
  })

  it('offers the base schema when every tile is unscoped', async () => {
    getSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup' }], customPropertyKeys: [{ name: 'plan' }] }),
    )
    render(
      <Provider>
        <DashboardFilterBar tiles={[unscopedTile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    openPicker()
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('plan'))
    expect(getSchema).toHaveBeenCalledTimes(1)
  })

  it('keeps restored filters visible and clearable even when schemas fail', async () => {
    getSchema.mockRejectedValue(new Error('offline'))
    const onChange = vi.fn()
    const filters = [createFilter('tenant', PropertySource.PROFILE, FilterOperator.EQUALS, 'acme')]
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile]} filters={filters} onChange={onChange} />
      </Provider>,
    )
    openPicker()
    await screen.findByText('Could not load filters. Retry')
    expect(screen.getByText('tenant')).toBeTruthy()
    fireEvent.click(screen.getByText('Clear all'))
    expect(onChange).toHaveBeenCalledWith([])
  })
})

describe('the filters of a dashboard with saved events', () => {
  const events = [SIGNED_UP_KIND, OLD_TRIAL_KIND, 'purchase'].map(kind => ({ event: { kind } }))
  const tile = create(DashboardTileSchema, { content: { case: 'insight', value: { spec: { events } } } })
  const LISTED = create(ListResponseSchema, { savedEvents: [SIGNED_UP, OLD_TRIAL] })
  const has: Record<string, string[]> = {
    page_view: ['shared', 'url'],
    account_created: ['shared', 'plan'],
    purchase: ['shared', 'amount'],
  }
  const open = async () => {
    render(
      <Provider store={createStore()}>
        <DashboardFilterBar tiles={[tile]} filters={[]} onChange={vi.fn()} />
      </Provider>,
    )
    await act(async () => openPicker())
  }

  beforeEach(() => {
    savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
    getSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
      create(GetFilterSchemaResponseSchema, {
        events: Object.keys(has).map(name => ({ name })),
        customPropertyKeys: has[eventKind]?.map(name => ({ name })),
      }),
    )
  })

  it('are on what the events that these count have too, and nobody asks for one by its id', async () => {
    await open()
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
    const asked = getSchema.mock.calls.map(([{ eventKind }]) => eventKind).sort()
    expect(asked).toEqual(['', 'account_created', 'page_view', 'purchase'])
  })

  it('wait until it is known what they count, which can be asked again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    savedEventsRPC.list.mockRejectedValueOnce(new Error('down'))
    await open()
    expect(screen.queryByTestId('available')).toBeNull()
    fireEvent.click(await screen.findByText('Could not load filters. Retry'))
    await waitFor(() => expect(screen.getByTestId('available').textContent).toBe('shared'))
  })
})

describe('dashboard filters at their limit', () => {
  const filters = (n: number) =>
    Array.from({ length: n }, (_, i) => createFilter(`p${i}`, PropertySource.CUSTOM, FilterOperator.EQUALS, 'v'))
  const bar = (count: number) =>
    render(
      <Provider>
        <DashboardFilterBar tiles={[eventTile]} filters={filters(count)} onChange={vi.fn()} />
      </Provider>,
    )

  it('stops adding filters at 50', () => {
    bar(50)
    expect(screen.getByTitle('Up to 50 filters')).toBeTruthy()
  })

  it('takes a 50th', () => {
    bar(49)
    expect(screen.queryByTitle('Up to 50 filters')).toBeNull()
  })
})
