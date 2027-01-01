import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  DashboardSchema,
  type DashboardTileInput,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  InsightType,
  QueryResponseSchema,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'

const rpc = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const IN_DOLLARS = { yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD }
const SPENT = { kind: 'purchase', filters: [], aggregation: AggregationType.SUM, aggregationProperty: 'amount' }

type Answer = MessageInitShape<typeof QueryResponseSchema>
const daily = (value: number): Answer => {
  const points = [2, 3].map(back => ({ time: timestampFromDate(new Date(Date.now() - back * 86_400_000)), value }))
  return { result: { case: 'trends', value: { series: [{ eventKind: 'purchase', points }] } } }
}
const answers = (answer: Answer) => rpc.query.mockResolvedValue(create(QueryResponseSchema, answer))

const open = async (params: Record<string, unknown>) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    search.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  window.history.replaceState(null, '', `/insights?${search}`)
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const address = () => new URLSearchParams(window.location.search)
const cells = () => screen.queryAllByRole('cell').map(cell => cell.textContent)
const select = async (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: option })))
}
const addToGrowth = async (): Promise<DashboardTileInput> => {
  rpc.addTiles.mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
  await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
  return rpc.addTiles.mock.calls[0]?.[0].tiles[0]
}

beforeEach(() => {
  vi.resetAllMocks()
  rpc.getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  rpc.list.mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockResolvedValue({ tiles: [] })
  answers(daily(70))
})

// Insights has no control for it, so a number that it doesn't fit could never lose it again.
describe('the number format that a link brings', () => {
  it('is on the chart for as long as its numbers are of the same thing', async () => {
    const BUYERS = { kind: 'purchase', filters: [], aggregation: AggregationType.UNIQUE_USERS }
    await open({ ef: [BUYERS], vw: 'table', vo: { suffix: ' buyers' } })
    await waitFor(() => expect(cells()).toContain('70 buyers'))

    // The answer on screen still counts buyers while the next one is on its way.
    let land = (_: Answer) => {}
    rpc.query.mockReturnValue(new Promise(resolve => (land = answer => resolve(create(QueryResponseSchema, answer)))))
    await select('measure Unique users', 'Total events')
    expect(address().has('vo')).toBe(false)
    await waitFor(() => expect(rpc.query).toHaveBeenCalledTimes(2))
    expect(cells()).toContain('70 buyers')
    await act(async () => land(daily(90)))
    expect(cells()).toContain('90')
    expect(cells().join()).not.toContain('buyers')

    answers(daily(70))
    await select('measure Total events', 'Unique users')
    await waitFor(() => expect(cells()).toContain('70 buyers'))
    expect(address().get('vo')).toBe('{"suffix":" buyers"}')
  })

  it('stays when the chart is split another way', async () => {
    await open({ ef: [SPENT], vw: 'table', vo: IN_DOLLARS, bd: ['$os'] })
    await waitFor(() => expect(cells()).toContain('$70.00'))
    fireEvent.click(screen.getByText('$os').parentElement?.nextElementSibling as Element)
    await waitFor(() => expect(rpc.query).toHaveBeenCalledTimes(2))
    expect(address().has('bd')).toBe(false)
    expect(cells()).toContain('$70.00')
    expect(address().has('vo')).toBe(true)
  })

  it('is what a target line is typed in', async () => {
    await open({ ef: [SPENT], vo: IN_DOLLARS })
    fireEvent.click(screen.getByRole('button', { name: /^analysis/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add target line' }))
    expect(screen.getByRole('textbox', { name: 'Target in USD' })).toBeTruthy()
  })

  it('goes to a dashboard with the chart, unless its numbers are of something else by then', async () => {
    answers({ result: { case: 'topK', value: { rows: [{ dimensionValue: 'books', value: 70 }] } } })
    const tk = {
      dimension: TopKQuery_Dimension.PROPERTY,
      property: 'category',
      metric: AggregationType.SUM,
      metricProperty: 'amount',
      limit: 10,
    }
    await open({ it: InsightType.TOP_K, tk, vo: IN_DOLLARS })
    expect(await screen.findByText('$70.00')).toBeTruthy()
    expect((await addToGrowth()).visualization).toMatchObject(IN_DOLLARS)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await select('measure Sum', 'Total events')
    expect((await addToGrowth()).visualization).toBeUndefined()
  })
})

describe('a target line in the address', () => {
  it('is there as it is typed', async () => {
    await open({ ef: [SPENT] })
    fireEvent.click(screen.getByRole('button', { name: /^analysis/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add target line' }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target' })
    fireEvent.change(field, { target: { value: '500' } })
    expect(address().get('vo')).toBe('{"goalLines":[{"value":500}]}')
    // Each key writes the address, and a browser takes only so many in ten seconds.
    expect(field.maxLength).toBe(20)
  })
})

describe('the view in the address', () => {
  it('follows the one that is picked', async () => {
    await open({ ef: [SPENT] })
    await select('view Line', 'Bar (stacked)')
    expect(address().get('vw')).toBe('bar-stacked')
    await select('view Bar (stacked)', 'Line')
    expect(address().has('vw')).toBe(false)
  })

  // Until it has a split, a sunburst is drawn as a line. So it is after a reload, with the sunburst still to come.
  it('is the picked one where another stands in for it', async () => {
    await open({ ef: [SPENT], vw: 'sunburst' })
    expect(screen.getByRole('button', { name: 'view Line' })).toBeTruthy()
    expect(address().get('vw')).toBe('sunburst')
    expect(address().has('nb')).toBe(false)
  })
})
