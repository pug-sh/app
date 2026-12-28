import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { atom, createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventNameMetaSchema,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { InsightType, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { InsightsRowAggregationControls } from '@/pages/routegen/insights/controls'
import { parseSpecRetention } from '@/pages/routegen/insights/retention-options'
import { EventFilterBar } from './event-filter-bar'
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

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

// As Insights and a tile's editor draw the row of a chart of sessions.
describe('the only row of a chart', () => {
  const draw = async (entry: EventFilterEntry) => {
    const store = createStore()
    const filtersAtom = atom([entry])
    const optionsAtom = atom(parseSpecRetention())
    await act(async () => {
      render(
        <Provider store={store}>
          <EventFilterBar
            filtersAtom={filtersAtom}
            events={EVENTS}
            schema={create(GetFilterSchemaResponseSchema, { autoPropertyKeys: [{ name: '$browser' }] })}
            schemaError={null}
            showLetters
            onlyRow
            maxEvents={1}
            renderRowExtra={(row, rowSchema, rowSchemaError) => (
              <InsightsRowAggregationControls
                insightType={InsightType.SESSION_STATS}
                entry={row}
                rowSchema={rowSchema}
                rowSchemaError={rowSchemaError}
                filtersAtom={filtersAtom}
                optionsAtom={optionsAtom}
                setAggregation={vi.fn()}
                setAggregationProperty={vi.fn()}
              />
            )}
          />
        </Provider>,
      )
    })
    return () => store.get(filtersAtom)
  }

  const click = (target: Element) => act(async () => void fireEvent.click(target))
  // A button that clears something holds an icon alone.
  const clears = () => screen.queryAllByRole('button', { name: '' })

  it('asks about any event until one is picked, with a filter and its measure at hand', async () => {
    await draw(createEntry(''))
    expect(screen.getByText('A')).toBeTruthy()
    expect(screen.getByText('Any event')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'measure Sessions' })).toBeTruthy()
    // Nothing to add, and nothing to clear.
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
    expect(clears()).toEqual([])
  })

  it('takes a measure and an event', async () => {
    const entries = await draw(createEntry(''))
    await click(screen.getByRole('button', { name: 'measure Sessions' }))
    await click(screen.getByRole('button', { name: 'Bounce rate' }))
    await click(screen.getByText('Any event'))
    await click(await screen.findByText('purchase'))
    expect(entries()).toMatchObject([{ kind: 'purchase', sessionMetric: SessionMetric.BOUNCE_RATE }])
    expect(screen.getByRole('button', { name: 'measure Bounce rate' })).toBeTruthy()
  })

  it.each([
    ['its event', "the event's own", 'purchase', 0],
    ['its event', "the row's", 'purchase', 1],
    ['any event with a filter', "the event's own", '', 0],
    ['any event with a filter', "the row's", '', 1],
  ])('stays with its measure when %s is cleared by %s button', async (_what, _whose, kind, which) => {
    const entry = createEntry(kind, { filters: [inGoa], sessionMetric: SessionMetric.AVG_DURATION })
    const entries = await draw(entry)
    // The one of the filter comes between them.
    const [own, , rows] = clears()
    await click([own, rows][which])
    expect(entries()).toMatchObject([
      { id: entry.id, kind: '', filters: [], sessionMetric: SessionMetric.AVG_DURATION },
    ])
    expect(clears()).toEqual([])
  })
})
