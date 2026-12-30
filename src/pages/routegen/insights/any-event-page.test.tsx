import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { Granularity, QueryResponseSchema, type TrendSeriesSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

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

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

const Insights = (await import('./index.page')).default

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
type Line = MessageInitShape<typeof TrendSeriesSchema>
// Three days of it, from the 7th unless said otherwise.
const line = (eventKind: string, values: number[], from = 7): Line => ({
  eventKind,
  points: values.map((value, day) => ({ time: timestampFromDate(jan(from + day)), value })),
})
const answer = (...series: Line[]) => create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })

const open = (more: Record<string, string> = {}) => {
  const params = new URLSearchParams({
    ef: JSON.stringify([{ kind: '', filters: [] }]),
    gr: String(Granularity.DAY),
    tf: String(jan(7).getTime()),
    tt: String(jan(10).getTime() - 1),
    ...more,
  })
  window.history.replaceState(null, '', `/insights?${params}`)
  render(<Insights />)
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset()
})

it.each<[string, Line[], string[]]>([
  ['one line', [line('', [8, 9, 7])], ['Any event']],
  // A server from before the one line doesn't read the question for it.
  [
    'a line for each kind, where that is the answer',
    [line('page_view', [5, 6, 4]), line('signup', [3, 3, 3])],
    ['page_view', 'signup'],
  ],
])('names %s', async (_, series, names) => {
  query.mockResolvedValue(answer(...series))
  open()
  fireEvent.click(await screen.findByRole('button', { name: 'view Line' }))
  fireEvent.click(screen.getByRole('button', { name: 'Table' }))
  const [, ...heads] = (await screen.findAllByRole('columnheader')).map(({ textContent }) => textContent)
  expect(heads).toEqual(names)
})

it('compares its one line with the previous period', async () => {
  query.mockResolvedValueOnce(answer(line('', [8, 9, 7]))).mockResolvedValueOnce(answer(line('', [4, 5, 3], 4)))
  open({ compare: 'prior' })
  expect(await screen.findByText('Dashed line is the previous period')).toBeTruthy()
  const [current, previous] = query.mock.calls.map(([{ spec }]) => spec)
  expect(current.events).toMatchObject([{ event: { kind: '' }, combineKinds: true }])
  expect(previous).toEqual(current)
})
