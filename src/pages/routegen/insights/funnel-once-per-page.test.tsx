import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type FunnelResultSchema,
  InsightType,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 160 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const open = (...more: string[]) => {
  const events = ['level_started', 'level_completed'].map(kind => ({ kind, filters: [] }))
  const search = [`it=${InsightType.FUNNEL}`, `ef=${encodeURIComponent(JSON.stringify(events))}`, ...more]
  window.history.replaceState(null, '', `/insights?${search.join('&')}`)
  return render(<Insights />)
}

const answer = (result: MessageInitShape<typeof FunnelResultSchema>) =>
  create(QueryResponseSchema, { result: { case: 'funnel', value: result } })
const funnel = (...people: number[]) => [
  { steps: people.map((total, i) => ({ eventKind: ['level_started', 'level_completed'][i], total })) },
]
const asked = (call: number) => query.mock.calls[call][0].spec.sameProperties
const inAddress = () => new URLSearchParams(window.location.search).get('fp')

const sent = (...own: string[]) =>
  create(GetFilterSchemaResponseSchema, { customPropertyKeys: own.map(name => ({ name, count: 5n })) })
const WITH_ID: Record<string, GetFilterSchemaResponse> = {
  level_started: sent('level', 'attempt_id'),
  level_completed: sent('attempt_id', 'level', 'score'),
}
const answersFor = async ({ eventKind }: { eventKind: string }) => WITH_ID[eventKind] ?? sent()

const openList = () => fireEvent.click(screen.getByRole('button', { name: /^Count once per/ }))
const offered = () => screen.queryAllByRole('option').map(({ textContent }) => textContent)
const pick = async (name: string) => fireEvent.click(await screen.findByRole('option', { name }))

beforeEach(() => {
  clearSchemaCache()
  getFilterSchema.mockReset().mockImplementation(answersFor)
  query.mockReset().mockResolvedValue(answer({ series: funnel(200, 170) }))
})

it('asks for the property in its address, and keeps it there', async () => {
  open('fp=attempt_id')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(asked(0)).toEqual(['attempt_id'])
  expect(inAddress()).toBe('attempt_id')
})

it('asks again once another is picked', async () => {
  open()
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(asked(0)).toEqual([])

  openList()
  await pick('attempt_id')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(asked(1)).toEqual(['attempt_id'])
  expect(inAddress()).toBe('attempt_id')

  openList()
  await pick('Person')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(asked(2)).toEqual([])
  expect(inAddress()).toBeNull()
})

describe('the list of what it can count once per', () => {
  it('waits for the properties of every step', async () => {
    let land = (_: GetFilterSchemaResponse) => {}
    const late = new Promise<GetFilterSchemaResponse>(resolve => (land = resolve))
    getFilterSchema.mockImplementation(request =>
      request.eventKind === 'level_completed' ? late : answersFor(request),
    )
    open()
    openList()
    expect(await screen.findByText('Loading...')).toBeTruthy()
    expect(offered()).toEqual(['Person'])

    await act(async () => land(WITH_ID.level_completed))
    expect(offered()).toEqual(['Person', 'attempt_id', 'level'])
  })

  // The filters' list offers what the others have. Here it would say that this step has it too.
  it('offers no property where those of one step are missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    getFilterSchema.mockImplementation(async request => {
      if (request.eventKind === 'level_completed') throw new Error('unavailable')
      return answersFor(request)
    })
    open()
    openList()
    expect(await screen.findByText('Failed to load')).toBeTruthy()
    expect(offered()).toEqual(['Person'])
  })
})
