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
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { EventQueryRow } from './event-query-row'
import type { ActiveFilter } from './filter-model'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getFilterSchema, getPropertyValues: vi.fn() }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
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
const draw = async (entry: EventFilterEntry, props: { anyEvent?: boolean; dates?: ReactNode } = {}) => {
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

describe('the dates of an event', () => {
  it('stand between the event and its filters', async () => {
    await draw(createEntry('purchase', { filters: [inGoa] }), { dates: <span>Last week</span> })
    const row = screen.getByText('Last week').parentElement?.textContent ?? ''
    expect(row.indexOf('purchase')).toBeLessThan(row.indexOf('Last week'))
    expect(row.indexOf('Last week')).toBeLessThan(row.indexOf('$region'))
  })
})
