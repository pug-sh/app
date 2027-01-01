import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  type InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { ensureSavedEventsAtom } from '@/data/saved-events.atoms'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { rows } from '@/test/event-picker'
import { READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { DataTab } from './data-tab'
import { DisplayTab } from './display-tab'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom({ getFilterSchema }), savedEventsRPCAtom: atom(savedEventsRPC) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const LISTED = create(ListResponseSchema, { savedEvents: [READ_BY_AI, SIGNED_UP] })

const onPatch = vi.fn()
// Both columns of the editor over one draft, as the page has them.
const Editor = ({ opened }: { opened: DashboardTile }) => {
  const [tile, setTile] = useState(opened)
  const write = (patch: Partial<DashboardTile>, ...how: (boolean | undefined)[]) => {
    onPatch(patch, ...how)
    setTile(before => ({ ...before, ...patch }))
  }
  return (
    <>
      <DataTab tile={tile} onPatch={write} />
      <DisplayTab tile={tile} onPatch={write} />
    </>
  )
}
const open = async (spec: MessageInitShape<typeof InsightQuerySpecSchema>, store = createStore()) => {
  const tile = create(DashboardTileSchema, {
    id: 't1',
    viewMode: DashboardTileViewMode.LINE,
    content: { case: 'insight', value: { spec } },
  })
  render(
    <Provider store={store}>
      <Editor opened={tile} />
    </Provider>,
  )
  await act(async () => {})
}
const openPicker = async (insightType: InsightType) => {
  await open({ insightType, events: [{ event: { kind: 'purchase' } }] })
  fireEvent.click(screen.getByText('purchase'))
}
const written = () => {
  const patch: Partial<DashboardTile> = onPatch.mock.lastCall?.[0]
  return patch.content?.case === 'insight' ? patch.content.value.spec : undefined
}

beforeEach(() => {
  clearSchemaCache()
  onPatch.mockReset()
  savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
  getFilterSchema
    .mockReset()
    .mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'account_created' }, { name: 'crawler_request' }] }),
    )
})

it.each([
  ['a trend', InsightType.TRENDS],
  ['the hours of a week', InsightType.WEEKDAY_HOUR],
  ['a funnel', InsightType.FUNNEL],
])('offers the saved events of the project to %s, and saves the id of the one picked', async (_, insightType) => {
  await openPicker(insightType)
  await act(async () => fireEvent.click(screen.getByRole('option', { name: 'Signed up' })))
  expect(written()).toMatchObject({ insightType, events: [{ event: { kind: SIGNED_UP_KIND } }] })
})

it.each([
  ['includes bots for one that only they do', 'Read by an assistant', READ_BY_AI_KIND, true],
  ['includes none for one of people', 'Signed up', SIGNED_UP_KIND, false],
])('%s', async (_, name, kind, includeBots) => {
  await openPicker(InsightType.TRENDS)
  await act(async () => fireEvent.click(screen.getByRole('option', { name })))
  expect(written()).toMatchObject({ events: [{ event: { kind } }], includeBots })
})

describe('the bots of a tile', () => {
  const trendOf = (kind: string, includeBots: boolean) => ({
    insightType: InsightType.TRENDS,
    events: [{ event: { kind }, aggregation: AggregationType.UNIQUE_USERS }],
    includeBots,
  })
  // As the dashboard around the tile asks for them, which has the names of its events from there.
  const listedBefore = async () => {
    const store = createStore()
    await store.set(ensureSavedEventsAtom)
    return store
  }
  const holdList = () => {
    let land = () => {}
    savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(LISTED))))
    return () => act(async () => land())
  }
  // How each write was made: before any edit, and by Pug itself. Undo takes back neither.
  const writes = () => onPatch.mock.calls.map(([, opening, found]) => ({ opening, found }))

  it.each([
    ['go with the saved event that needed them', READ_BY_AI_KIND, 'Read by an assistant', false],
    ['stay where somebody chose them', SIGNED_UP_KIND, 'Signed up', true],
  ])('%s', async (_, kind, name, includeBots) => {
    await open(trendOf(kind, true))
    fireEvent.click(screen.getByText(name))
    await act(async () => fireEvent.click(screen.getByRole('option', { name: /account_created/ })))
    expect(written()).toMatchObject({ events: [{ event: { kind: 'account_created' } }], includeBots })
    expect(writes()).toEqual([{ opening: false, found: false }])
  })

  it('are written by the switch as an edit', async () => {
    await open(trendOf(SIGNED_UP_KIND, false))
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(written()?.includeBots).toBe(true)
    expect(writes()).toEqual([{ opening: false, found: false }])
  })

  // It was saved over MCP, or before the saved event counted what only bots do.
  it('are added as a tile opens whose saved event needs them', async () => {
    await open(trendOf(READ_BY_AI_KIND, false), await listedBefore())
    expect(written()?.includeBots).toBe(true)
    expect(writes()).toEqual([{ opening: true, found: true }])
  })

  it('are added in the same way once the project’s are known, however late', async () => {
    const land = holdList()
    await open(trendOf(READ_BY_AI_KIND, false))
    expect(writes()).toEqual([])
    await land()
    expect(written()?.includeBots).toBe(true)
    expect(writes()).toEqual([{ opening: true, found: true }])
  })

  it('are added without a step after an edit too', async () => {
    const land = holdList()
    await open(trendOf(READ_BY_AI_KIND, false))
    fireEvent.click(screen.getByText('Cookieless excluded'))
    await land()
    expect(written()).toMatchObject({ includeBots: true, includeCookieless: true })
    expect(writes()).toEqual([
      { opening: false, found: false },
      { opening: false, found: true },
    ])
  })

  // Written into the steps before it, they would bring the usual range along, and Undo would do nothing. Without a
  // measure, as somebody can write it by hand, the editor reads more in the query than it says.
  it('are added without a step after an edit in the other column too', async () => {
    const land = holdList()
    await open({ insightType: InsightType.TRENDS, events: [{ event: { kind: READ_BY_AI_KIND } }] })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Usual range' }))
    await land()
    expect(written()).toMatchObject({ includeBots: true, includeUsualRange: true })
    expect(writes()).toEqual([{}, { opening: false, found: true }])
  })

  it('are left as they are in a tile that has them, however late the project’s are known', async () => {
    const land = holdList()
    await open(trendOf(READ_BY_AI_KIND, true))
    await land()
    expect(writes()).toEqual([])
    expect(screen.getByText('Bots shown').closest('button')?.getAttribute('aria-disabled')).toBe('true')
  })
})

it('offers none to a retention, which the server refuses with one', async () => {
  await openPicker(InsightType.RETENTION)
  expect(rows()).toEqual(['account_created | 0', 'crawler_request | 0'])
  expect(savedEventsRPC.list).not.toHaveBeenCalled()
})
