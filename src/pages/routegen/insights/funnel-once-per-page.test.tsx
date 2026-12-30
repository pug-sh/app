import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type FunnelResultSchema,
  InsightType,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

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

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset().mockResolvedValue(answer({ series: funnel(200, 170) }))
})

it('asks for the property in its address, and keeps it there', async () => {
  open('fp=attempt_id')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(asked(0)).toEqual(['attempt_id'])
  expect(new URLSearchParams(window.location.search).get('fp')).toBe('attempt_id')
})
