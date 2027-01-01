import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  EventNameMetaSchema,
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
} from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type DashboardTile,
  DashboardTileSchema,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache, noteNamesAtom } from '@/hooks/use-global-filter-schema'
import { withStep } from '../../insights/breakdown-step'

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
  const store = createStore()
  let draft = saved
  let write = (_: Partial<DashboardTile>) => {}
  const Editor = () => {
    const [tile, setTile] = useState(saved)
    draft = tile
    write = patch => setTile(current => ({ ...current, ...patch }))
    const onPatch = (patch: Partial<DashboardTile>) => {
      patches.push(patch)
      write(patch)
    }
    return <DataTab tile={tile} onPatch={onPatch} />
  }
  render(
    <Provider store={store}>
      <Editor />
    </Provider>,
  )
  // Of the project, and of each of the three events.
  await waitFor(() => expect(getFilterSchema).toHaveBeenCalledTimes(4))
  await act(async () => {})
  const specNow = () => (draft.content.case === 'insight' ? draft.content.value.spec : undefined)
  return {
    patches,
    spec: specNow,
    // As the board does, once it has found the step.
    find: (step: number) => {
      const spec = withStep(specNow() ?? create(InsightQuerySpecSchema), step)
      act(() => write({ content: { case: 'insight', value: create(InsightTileContentSchema, { spec }) } }))
    },
    comeIn: (name: string) =>
      act(async () => store.set(noteNamesAtom, [create(EventNameMetaSchema, { name, count: 5n })])),
  }
}

const STEP = /^value from step/
const chip = () => screen.queryByRole('button', { name: STEP })?.textContent
const openList = () => {
  fireEvent.click(screen.getByRole('button', { name: STEP }))
  return within(screen.getByRole('dialog'))
}
const breakBy = async (property: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Breakdown' }))
  const option = await screen.findByRole('option', { name: new RegExp(`^${property}`) })
  await act(async () => void fireEvent.click(option))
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

// It looks for it with these settings open or closed, so it's the one that writes it.
it('leaves a step that is found late to the board, and goes by the one it writes', async () => {
  let read = () => {}
  const late = new Promise<void>(resolve => (read = resolve))
  getFilterSchema.mockImplementation(async ({ eventKind }) => {
    if (!eventKind) return sent('payment_method')
    await late
    return SENT[eventKind]
  })
  const tile = await edit(checkout())
  await breakBy('payment_method')
  await act(async () => read())
  expect(tile.spec()).toMatchObject({ ...byMethod, breakdownStep: 3 })
  expect(tile.patches).toHaveLength(1)

  tile.find(2)
  expect(chip()).toBe('value from step2. payment_started')
  expect(tile.patches).toHaveLength(1)
  fireEvent.click(screen.getByText('Bots hidden'))
  expect(tile.spec()).toMatchObject({ includeBots: true, breakdownStep: 2 })
  expect(tile.patches).toHaveLength(2)
})

it('writes nothing as the board finds the step of a tile that is only opened', async () => {
  const tile = await edit(checkout({ ...byMethod, breakdownStep: 3 }))
  tile.find(2)
  expect(chip()).toBe('value from step2. payment_started')
  expect(tile.patches).toEqual([])
})

// The chart goes by the tile's, so another one on the chip would be wrong.
it('keeps the step as an event comes in that could have been it', async () => {
  const comesIn = sent('payment_method')
  const isIn = { now: false }
  getFilterSchema.mockImplementation(async ({ eventKind }) => {
    if (eventKind && SENT[eventKind] && eventKind !== 'added_to_cart') return SENT[eventKind]
    if (isIn.now) return comesIn
    return create(GetFilterSchemaResponseSchema, { events: named(KINDS.slice(1)) })
  })
  const tile = await edit(checkout())
  await breakBy('payment_method')
  expect(tile.spec()).toMatchObject({ ...byMethod, breakdownStep: 2 })

  isIn.now = true
  await tile.comeIn('added_to_cart')
  fireEvent.click(screen.getByRole('button', { name: STEP }))
  expect(chip()).toBe('value from step2. payment_started')
  expect(tile.patches).toHaveLength(1)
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
