import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  Granularity,
  InsightType,
  QueryResponseSchema,
  type TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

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

describe('a look at another kind of chart', () => {
  const plan = { kind: 'single', property: 'plan', source: PropertySource.CUSTOM, value: 'pro' }
  const onlyPro = { kind: '', filters: [{ ...plan, operator: FilterOperator.EQUALS }] }
  const asksOnlyPro = { event: { kind: '', filters: [{ property: 'plan', value: 'pro' }] } }

  beforeEach(() => void query.mockResolvedValue(create(QueryResponseSchema, {})))

  const lookAt = async (name: string) => {
    fireEvent.click(screen.getByText('insight'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  }
  const lastAsked = () => query.mock.lastCall?.[0].spec
  const inTheAddress = () => JSON.parse(new URLSearchParams(window.location.search).get('ef') ?? '[]')

  it.each([
    ['Retention', 'Funnel', InsightType.RETENTION],
    ['Retention', 'Top K', InsightType.RETENTION],
    ['Retention', 'Map', InsightType.RETENTION],
    ['Trends', 'Funnel', InsightType.TRENDS],
    ['Trends', 'Top K', InsightType.TRENDS],
  ])('leaves %s the row that is only a filter, through %s', async (name, other, insightType) => {
    open({ it: String(insightType), ef: JSON.stringify([onlyPro]) })
    await waitFor(() => expect(lastAsked()).toMatchObject({ insightType, events: [asksOnlyPro] }))
    await lookAt(other)
    expect(inTheAddress()).toEqual([])
    query.mockClear()

    await lookAt(name)
    expect(screen.getByText('pro')).toBeTruthy()
    expect(inTheAddress()).toMatchObject([onlyPro])
    await waitFor(() => expect(lastAsked()).toMatchObject({ insightType, events: [asksOnlyPro] }))
  })

  it('asks a funnel only about events with a name', async () => {
    open({ ef: JSON.stringify([onlyPro, { kind: 'signup', filters: [] }]) })
    await lookAt('Funnel')
    await waitFor(() => expect(lastAsked()?.insightType).toBe(InsightType.FUNNEL))
    expect(lastAsked().events).toMatchObject([{ event: { kind: 'signup', filters: [] } }])
  })

  it('asks a funnel nothing while its only row waits for an event', async () => {
    open({ ef: JSON.stringify([onlyPro]) })
    await waitFor(() => expect(query).toHaveBeenCalled())
    await lookAt('Funnel')
    // The row's own button, and the one that adds a row.
    expect(screen.getAllByRole('button', { name: 'Event' })).toHaveLength(2)
    expect(screen.queryByText('pro')).toBeNull()
    expect(screen.getByText('Pick an event above to start')).toBeTruthy()
  })

  it('gives Trends its Any event again', async () => {
    open({ ef: '' })
    await waitFor(() => expect(lastAsked()).toMatchObject({ events: [{ event: { kind: '' }, combineKinds: true }] }))
    await lookAt('Funnel')
    // Without a filter there is nothing to keep, so no row waits.
    expect(screen.getAllByRole('button', { name: 'Event' })).toHaveLength(1)
    query.mockClear()

    await lookAt('Trends')
    expect(screen.getByRole('button', { name: 'Any event' })).toBeTruthy()
    await waitFor(() => expect(lastAsked()).toMatchObject({ events: [{ event: { kind: '' }, combineKinds: true }] }))
  })
})
