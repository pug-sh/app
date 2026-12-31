import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type DashboardTile, DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { rows } from '@/test/event-picker'
import { READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { DataTab } from './data-tab'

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

const onPatch = vi.fn()
const openPicker = async (insightType: InsightType) => {
  const spec = { insightType, events: [{ event: { kind: 'purchase' } }] }
  const tile = create(DashboardTileSchema, { id: 't1', content: { case: 'insight', value: { spec } } })
  render(
    <Provider store={createStore()}>
      <DataTab tile={tile} onPatch={onPatch} />
    </Provider>,
  )
  await act(async () => {})
  fireEvent.click(screen.getByText('purchase'))
}

beforeEach(() => {
  clearSchemaCache()
  onPatch.mockReset()
  savedEventsRPC.list
    .mockReset()
    .mockResolvedValue(create(ListResponseSchema, { savedEvents: [READ_BY_AI, SIGNED_UP] }))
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
  const patch: Partial<DashboardTile> = onPatch.mock.lastCall?.[0]
  expect(patch.content?.value).toMatchObject({ spec: { insightType, events: [{ event: { kind: SIGNED_UP_KIND } }] } })
})

it.each([
  ['includes bots for one that only they do', 'Read by an assistant', READ_BY_AI_KIND, true],
  ['includes none for one of people', 'Signed up', SIGNED_UP_KIND, false],
])('%s', async (_, name, kind, includeBots) => {
  await openPicker(InsightType.TRENDS)
  await act(async () => fireEvent.click(screen.getByRole('option', { name })))
  const patch: Partial<DashboardTile> = onPatch.mock.lastCall?.[0]
  expect(patch.content?.value).toMatchObject({ spec: { events: [{ event: { kind } }], includeBots } })
})

it('offers none to a retention, which the server refuses with one', async () => {
  await openPicker(InsightType.RETENTION)
  expect(rows()).toEqual(['account_created | 0', 'crawler_request | 0'])
  expect(savedEventsRPC.list).not.toHaveBeenCalled()
})
