import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { atom, createStore, Provider, useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventNameMetaSchema,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { savedKind } from '@/lib/saved-events'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { EventQueryRow } from './event-query-row'
import type { ActiveFilter } from './filter-model'

const { getFilterSchema, getPropertyValues } = vi.hoisted(() => ({
  getFilterSchema: vi.fn(),
  getPropertyValues: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    insightsRPCAtom: atom({ getFilterSchema, getPropertyValues }),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1' }), projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})

const inGoa: ActiveFilter = {
  kind: 'single',
  property: '$region',
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value: 'Goa',
}
const EVENTS = [create(EventNameMetaSchema, { name: 'purchase', count: 3n })]

// The rows as a page draws them, and a look at what they hold.
const draw = async (
  entry: EventFilterEntry,
  props: { anyEvent?: boolean; allowAnyEvent?: boolean; dates?: ReactNode } = {},
) => {
  const store = createStore()
  const filtersAtom = atom([entry])
  const Rows = () =>
    useAtomValue(filtersAtom).map(row => (
      <EventQueryRow
        key={row.id}
        filtersAtom={filtersAtom}
        entry={row}
        events={EVENTS}
        eventsLoaded
        schema={create(GetFilterSchemaResponseSchema, { autoPropertyKeys: [{ name: '$browser' }] })}
        schemaError={null}
        {...props}
      />
    ))
  await act(async () => {
    render(
      <Provider store={store}>
        <Rows />
      </Provider>,
    )
  })
  return () => store.get(filtersAtom)
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  getPropertyValues.mockReset().mockResolvedValue({ values: [] })
})

describe('an entry without a kind', () => {
  it('is any event, with its filters, where the page can ask for that', async () => {
    await draw(createEntry('', { filters: [inGoa] }), { anyEvent: true })
    expect(screen.getByText('Any event')).toBeTruthy()
    expect(screen.getByText('$region')).toBeTruthy()

    // Its filters are any event's, so they come from the project's own schema.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Filter' })))
    expect(screen.getByText('$browser')).toBeTruthy()
  })

  it('still asks for an event elsewhere, and hides what it can not use', async () => {
    await draw(createEntry('', { filters: [inGoa] }))
    expect(screen.getByRole('button', { name: 'Event' })).toBeTruthy()
    expect(screen.queryByText('Any event')).toBeNull()
    expect(screen.queryByText('$region')).toBeNull()
  })

  it('takes the event picked instead', async () => {
    const entries = await draw(createEntry(''), { anyEvent: true })
    await act(async () => void fireEvent.click(screen.getByText('Any event')))
    await act(async () => void fireEvent.click(await screen.findByText('purchase')))
    expect(entries()).toMatchObject([{ kind: 'purchase', filters: [] }])
    expect(screen.queryByText('Any event')).toBeNull()
  })
})

// As a trend draws its rows. `perKind` marks one that was saved with a line for each kind.
describe('the event picked for a trend', () => {
  const amount = { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
  const pick = async (now: string, next: RegExp) => {
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: now })))
    await act(async () => void fireEvent.click(await screen.findByRole('option', { name: next })))
  }

  it.each([
    ['its filter', { filters: [inGoa] }],
    ['the property that it sums', amount],
  ])('makes one line of Any event, which keeps %s', async (_, asked) => {
    const entry = createEntry('', { ...asked, perKind: true })
    const entries = await draw(entry, { anyEvent: true, allowAnyEvent: true })
    await pick('Any event', /Any event/)
    expect(entries()).toEqual([{ ...entry, perKind: undefined }])
  })

  it('changes nothing when the row has it already', async () => {
    const entry = createEntry('purchase', { ...amount, filters: [inGoa] })
    const entries = await draw(entry, { anyEvent: true, allowAnyEvent: true })
    await pick('purchase', /purchase/)
    expect(entries()).toEqual([entry])
  })

  it('takes the filters and the property of another one away', async () => {
    const entry = createEntry('', { ...amount, filters: [inGoa], perKind: true })
    const entries = await draw(entry, { anyEvent: true, allowAnyEvent: true })
    await pick('Any event', /purchase/)
    const bare = { filters: [], aggregationProperty: '', perKind: undefined }
    expect(entries()).toEqual([{ ...entry, ...bare, kind: 'purchase' }])
  })

  it('goes with its row, Any event too', async () => {
    const entries = await draw(createEntry('', { filters: [inGoa] }), { anyEvent: true, allowAnyEvent: true })
    // The filter has one of its own before it.
    const [, removesRow] = screen.getAllByRole('button', { name: '' })
    await act(async () => void fireEvent.click(removesRow))
    expect(entries()).toEqual([])
  })
})

describe('the dates of an event', () => {
  it('stand between the event and its filters', async () => {
    await draw(createEntry('purchase', { filters: [inGoa] }), { dates: <span>Last week</span> })
    const row = screen.getByText('Last week').parentElement?.textContent ?? ''
    expect(row.indexOf('purchase')).toBeLessThan(row.indexOf('Last week'))
    expect(row.indexOf('Last week')).toBeLessThan(row.indexOf('$region'))
  })
})

describe('the filters of a saved event', () => {
  const PAID = create(SavedEventSchema, {
    id: 'd5l0a1b2c3d4e5f6g7ha',
    displayName: 'Paid',
    events: [{ kind: 'purchase', filters: [{ property: 'currency', value: 'INR' }] }, { kind: 'purchase' }],
  })
  const SENT: Record<string, string[]> = {
    page_view: ['plan', 'referrer'],
    account_created: ['plan', 'method'],
  }
  const openFilters = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Filter' })))
  const kindsAsked = (rpc: typeof getFilterSchema) => rpc.mock.calls.map(([{ eventKind }]) => eventKind)

  beforeEach(() => {
    clearSchemaCache()
    savedEventsRPC.list
      .mockReset()
      .mockResolvedValue(create(ListResponseSchema, { savedEvents: [PAID, SIGNED_UP, OLD_TRIAL] }))
    getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
      create(GetFilterSchemaResponseSchema, {
        events: Object.keys(SENT).map(name => ({ name })),
        customPropertyKeys: SENT[eventKind]?.map(name => ({ name, count: 1n })),
      }),
    )
  })

  it('are by what all of its events have', async () => {
    await draw(createEntry(SIGNED_UP_KIND))
    await openFilters()
    expect(screen.getByText('plan')).toBeTruthy()
    expect(screen.queryByText('referrer')).toBeNull()
    expect(screen.queryByText('method')).toBeNull()
    expect(kindsAsked(getFilterSchema)).toEqual(['page_view', 'account_created'])
  })

  it('have nothing to go by once it was deleted', async () => {
    await draw(createEntry(OLD_TRIAL_KIND))
    await openFilters()
    expect(screen.getByText('No properties')).toBeTruthy()
  })

  it('can be asked for again where the project could not be', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    savedEventsRPC.list.mockRejectedValueOnce(new Error('down'))
    await draw(createEntry(SIGNED_UP_KIND))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'retry schema' })))
    expect(screen.queryByRole('button', { name: 'retry schema' })).toBeNull()
    await openFilters()
    expect(screen.getByText('plan')).toBeTruthy()
  })

  it.each([
    ['its one event', savedKind(PAID), 'purchase'],
    ['all events, where it has several', SIGNED_UP_KIND, ''],
  ])('suggest the values of %s', async (_, kind, asked) => {
    await draw(createEntry(kind, { filters: [inGoa] }))
    await act(async () => void fireEvent.click(screen.getByText('Goa')))
    expect(kindsAsked(getPropertyValues)).toEqual([asked])
  })
})
