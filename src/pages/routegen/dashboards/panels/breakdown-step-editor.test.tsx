import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'jotai'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type DashboardTile, DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getFilterSchema }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const { DataTab } = await import('./data-tab')

const KINDS = ['added_to_cart', 'payment_started', 'order_paid']
// Every answer lists all of the project's events, as the server's do.
const named = (names: string[]) => names.map(name => ({ name, count: 5n }))
const sent = (...own: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: named(KINDS), customPropertyKeys: named(own) })
const SENT: Record<string, GetFilterSchemaResponse> = {
  added_to_cart: sent('cart_id'),
  payment_started: sent('cart_id', 'payment_method'),
  order_paid: sent('payment_method', 'order_id'),
}

const { FUNNEL, TRENDS } = InsightType
type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const checkout = (more: Spec = {}): Spec => ({
  insightType: FUNNEL,
  events: KINDS.map(kind => ({ event: { kind } })),
  ...more,
})
const byMethod = { breakdowns: [{ property: 'payment_method' }] }

const edit = async (spec: Spec) => {
  const saved = create(DashboardTileSchema, { id: 'tile-1', content: { case: 'insight', value: { spec } } })
  const patches: Partial<DashboardTile>[] = []
  let draft = saved
  const Editor = () => {
    const [tile, setTile] = useState(saved)
    draft = tile
    const onPatch = (patch: Partial<DashboardTile>) => {
      patches.push(patch)
      setTile(current => ({ ...current, ...patch }))
    }
    return <DataTab tile={tile} onPatch={onPatch} />
  }
  render(<Editor />, { wrapper: Provider })
  // Of the project, and of each of the three events.
  await waitFor(() => expect(getFilterSchema).toHaveBeenCalledTimes(4))
  await act(async () => {})
  return { patches, spec: () => (draft.content.case === 'insight' ? draft.content.value.spec : undefined) }
}

const STEP = /^value from step/
const chip = () => screen.queryByRole('button', { name: STEP })?.textContent
const openList = () => {
  fireEvent.click(screen.getByRole('button', { name: STEP }))
  return within(screen.getByRole('dialog'))
}
const breakBy = async (property: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Breakdown' }))
  await act(async () => void fireEvent.click(await screen.findByRole('option', { name: new RegExp(`^${property}`) })))
}

beforeEach(() => {
  clearSchemaCache()
  getFilterSchema.mockReset().mockImplementation(async ({ eventKind }) => SENT[eventKind] ?? sent())
})

// Neither one split by a later step, nor one from before there was a choice, though a later step has the property.
it.each<[string, Spec, string]>([
  ['by a later step', { ...byMethod, breakdownStep: 2 }, '2. payment_started'],
  ['as it was before', byMethod, '1. added_to_cart'],
])('writes nothing when a tile split %s is only opened', async (_, more, step) => {
  const tile = await edit(checkout(more))
  expect(chip()).toBe(`value from step${step}`)
  expect(tile.patches).toEqual([])
})

// Two writes would be two steps back.
it('finds the step of a breakdown that is added, in one write', async () => {
  const tile = await edit(checkout())
  expect(chip()).toBeUndefined()
  await breakBy('payment_method')
  expect(tile.spec()).toMatchObject({ ...byMethod, breakdownStep: 2 })
  expect(tile.patches).toHaveLength(1)
  expect(chip()).toBe('value from step2. payment_started')
})

it('finds it again for one breakdown more', async () => {
  const tile = await edit(checkout({ breakdowns: [{ property: 'cart_id' }] }))
  expect(chip()).toBe('value from step1. added_to_cart')
  await breakBy('payment_method')
  expect(tile.spec()).toMatchObject({ breakdowns: [{ property: 'cart_id' }, ...byMethod.breakdowns], breakdownStep: 2 })
  expect(tile.patches).toHaveLength(1)
  expect(chip()).toBe('value from step2. payment_started')
})

it('goes by another step once that is picked, and never by the last', async () => {
  const tile = await edit(checkout({ ...byMethod, breakdownStep: 2 }))
  const last = openList().getByRole('button', { name: /^3\. order_paid/ })
  expect(last.textContent).toBe('3. order_paidNothing comes after it to compare. Trends can break it down.')
  fireEvent.click(last)
  expect(tile.patches).toEqual([])
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^1\. added_to_cart/ }))
  expect(tile.spec()).toMatchObject({ ...byMethod, breakdownStep: 0 })
})

it('keeps the step through an edit of something else', async () => {
  const tile = await edit(checkout({ ...byMethod, breakdownStep: 2 }))
  fireEvent.click(screen.getByText('Bots hidden'))
  expect(tile.spec()).toMatchObject({ includeBots: true, breakdownStep: 2 })
})

it('asks it of funnels alone', async () => {
  const tile = await edit({ ...checkout(byMethod), insightType: TRENDS })
  expect(chip()).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: 'insight Trends' }))
  fireEvent.click(screen.getByRole('button', { name: 'Funnel' }))
  expect(tile.spec()).toMatchObject({ insightType: FUNNEL, breakdownStep: 2 })
  expect(chip()).toBe('value from step2. payment_started')
})
