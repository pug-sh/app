import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { Granularity, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { tsToDate } from '@/lib/timestamp'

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
    activeProjectTimezoneAtom: atom('America/New_York'),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

const Insights = (await import('./index.page')).default

const from = new Date('2026-01-02T05:00:00Z')
const to = new Date('2026-01-03T04:59:59.999Z')
const computedAt = new Date('2026-01-02T08:20:00Z')
const priorFrom = new Date('2026-01-01T05:00:00Z')
const priorTo = new Date('2026-01-01T08:20:00Z')
const caption = 'Dashed line is the previous period'

const answer = (at: Date, value: number, computed?: Date) =>
  create(QueryResponseSchema, {
    computedAt: computed && timestampFromDate(computed),
    result: {
      case: 'trends',
      value: { series: [{ eventKind: 'page_view', points: [{ time: timestampFromDate(at), value }] }] },
    },
  })

const open = (compare = false, granularity = Granularity.HOUR, start = from, end = to) => {
  const params = new URLSearchParams({
    ef: JSON.stringify([{ kind: 'page_view', filters: [] }]),
    gr: String(granularity),
    tf: String(start.getTime()),
    tt: String(end.getTime()),
  })
  if (compare) params.set('compare', 'prior')
  window.history.replaceState(null, '', `/insights?${params}`)
  return render(<Insights />)
}

const select = (button: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: button }))
  fireEvent.click(screen.getByRole('button', { name: option }))
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset()
})

it('compares the same elapsed part of the previous project day using the current filters', async () => {
  query.mockResolvedValueOnce(answer(from, 8, computedAt)).mockResolvedValueOnce(answer(priorFrom, 4))
  open()
  await waitFor(() => expect(query).toHaveBeenCalledOnce())

  select('compare Off', 'Previous period')
  expect(await screen.findByText(caption)).toBeTruthy()
  const [current, previous] = query.mock.calls.map(([request]) => request)
  expect(previous.spec).toEqual(current.spec)
  expect(previous.granularity).toEqual(current.granularity)
  expect(tsToDate(previous.timeRange.from)).toEqual(priorFrom)
  expect(tsToDate(previous.timeRange.to)).toEqual(priorTo)
  expect(new URLSearchParams(window.location.search).get('compare')).toBe('prior')

  select('view Line', 'Area')
  expect(screen.getByText(caption)).toBeTruthy()
  select('view Area', 'Bar (stacked)')
  expect(screen.queryByText(caption)).toBeNull()
  expect(query).toHaveBeenCalledTimes(2)

  select('compare Off', 'Off')
  expect(new URLSearchParams(window.location.search).has('compare')).toBe(false)
})

it('restores the comparison from a link and displays an empty current window against prior activity', async () => {
  query
    .mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'trends', value: {} } }))
    .mockResolvedValueOnce(answer(priorFrom, 4))
  open(true)
  expect(await screen.findByText(caption)).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(2)
  // The page also holds the longest change, out of sight, which reads the same here.
  expect(screen.getByText('vs prior day').parentElement?.textContent).toBe('vs prior day −100%')
})

it('has room for the change since the previous period, then says it and whether it could be chance', async () => {
  // Whole days in New York, from December 5 on and in the two weeks before.
  const days = (first: number, values: number[]) =>
    create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: {
          series: [
            {
              eventKind: 'page_view',
              points: values.map((value, i) => ({
                time: timestampFromDate(new Date(Date.UTC(2025, 10, first + i, 5))),
                value,
              })),
            },
          ],
        },
      },
    })
  const steady = Array.from({ length: 14 }, (_, i) => 100 + (i % 5))
  let settlePrior = () => {}
  query
    .mockResolvedValueOnce(
      days(
        35,
        steady.map(value => value * 0.7),
      ),
    )
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          settlePrior = () => resolve(days(21, steady))
        }),
    )
  const [start, end] = [new Date('2025-12-05T05:00:00Z'), new Date('2025-12-19T04:59:59.999Z')]
  open(true, Granularity.DAY, start, end)
  const room = await screen.findByText('vs prior 2w −100%, could be chance')
  expect(room.classList).toContain('invisible')
  expect(screen.queryByText('vs prior 2w')).toBeNull()

  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  await act(async () => settlePrior())
  expect(screen.getByText('vs prior 2w').parentElement?.textContent).toBe('vs prior 2w −30%, likely real')
  expect(room.isConnected).toBe(true)
})

it('clears the prior line when filters change and retries a failed comparison by itself', async () => {
  let settleCurrent = () => {}
  query
    .mockResolvedValueOnce(answer(from, 8, computedAt))
    .mockResolvedValueOnce(answer(priorFrom, 4))
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          settleCurrent = () => resolve(answer(from, 9, computedAt))
        }),
    )
    .mockRejectedValueOnce(new Error('Comparison failed'))
    .mockResolvedValueOnce(answer(priorFrom, 5))
  open(true)
  expect(await screen.findByText(caption)).toBeTruthy()

  fireEvent.click(screen.getByText('Bots hidden'))
  expect(screen.queryByText(caption)).toBeNull()
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  await act(async () => settleCurrent())
  expect(await screen.findByText(/Compare unavailable/)).toBeTruthy()
  expect(query.mock.calls[3][0].spec.includeBots).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText(caption)).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(5)
})
