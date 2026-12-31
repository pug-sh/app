import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { answerWith, type NewAndLostAnswer, periodFrom, WEEKS } from '@/test/new-and-lost-answers'

const { query, list } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list }) }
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

const { DashboardInsightContent } = await import('./insight-tile-content')
const { SharedTileBody } = await import('./shared-tile-body')

const { MINUTE, HOUR, DAY, WEEK, MONTH } = Granularity
const NOW = new Date('2026-12-23T12:00:00Z')
const FOUR_WEEKS = { from: new Date('2026-11-29T00:00:00Z'), to: NOW }
const A_DAY = { from: new Date('2026-12-22T12:00:00Z'), to: NOW }

const spec = create(InsightQuerySpecSchema, {
  insightType: InsightType.NEW_AND_LOST,
  events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.TOTAL }],
})
const resultOf = (value: NewAndLostAnswer) => create(QueryResponseSchema, { result: { case: 'newAndLost', value } })
const tileOf = (more: MessageInitShape<typeof DashboardTileSchema> = {}) =>
  create(DashboardTileSchema, {
    id: 't1',
    content: { case: 'insight', value: { spec } },
    viewMode: DashboardTileViewMode.NEW_AND_LOST,
    ...more,
  })

const show = ({
  range = FOUR_WEEKS,
  granularity = WEEK,
  ...more
}: MessageInitShape<typeof DashboardTileSchema> & { range?: typeof FOUR_WEEKS; granularity?: Granularity } = {}) =>
  render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        tile={tileOf(more)}
        query={create(QueryRequestSchema, { spec })}
        defaultTimeRange={undefined}
        timeRangeOverride={range}
        granularityOverride={granularity}
        queryKeyPrefix="test-tile"
        compact
      />
    </Provider>,
  )

const rowsIn = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map(row => [...row.children].map(({ textContent }) => textContent))

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  query.mockReset().mockResolvedValue(resultOf(WEEKS))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
})
afterEach(() => void vi.useRealTimers())

describe('a tile of new and lost', () => {
  it('has its bars, their numbers and the notes on them', async () => {
    const { container } = show()
    expect(await screen.findByText('+260')).toBeTruthy()
    expect(container.querySelectorAll('.series-bar').length).toBeGreaterThan(0)
    const [, ...weeks] = rowsIn(screen.getByRole('table'))
    expect(weeks.at(-1)).toEqual(['Dec 20 – Dec 26', '270', '35', '815', 'known when it ends'])
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
  })

  // Who is lost from one hour to the next says nothing, and the server refuses to count it.
  it.each([
    ['by minute', MINUTE, DAY, '2026-12-22T00:00:00Z'],
    ['by hour', HOUR, DAY, '2026-12-22T00:00:00Z'],
    ['by day', DAY, DAY, '2026-12-22T00:00:00Z'],
    ['by week', WEEK, WEEK, '2026-12-20T00:00:00Z'],
    ['by month', MONTH, MONTH, '2026-12-01T00:00:00Z'],
  ])('asks in days at least on a board %s', async (_, board, asked, start) => {
    show({ range: A_DAY, granularity: board })
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(1))
    const [{ granularity, timeRange }] = query.mock.calls[0] as [QueryRequest]
    expect([granularity, timestampDate(timeRange!.from!)]).toEqual([asked, new Date(start)])
  })

  // A tile keeps what was chosen for the line it was before.
  it('compares nothing, whatever it has stored', async () => {
    show({ compare: ComparePeriod.PRIOR })
    expect(await screen.findByText('+260')).toBeTruthy()
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('says when nobody did the event', async () => {
    query.mockResolvedValue(resultOf(answerWith(WEEK, [])))
    show()
    expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
  })
})

// The server answers a tile of an hourly board by day.
it('names its bars by the size in the answer on a public link', () => {
  const byDay = answerWith(DAY, [
    periodFrom('2026-12-22T00:00:00Z', [5, 1, 40, 4]),
    periodFrom('2026-12-23T00:00:00Z', [2, 0, 7]),
  ])
  const outcome = { case: 'result' as const, value: resultOf(byDay) }
  render(
    <Provider store={createStore()}>
      <SharedTileBody
        renderedTile={create(RenderedTileSchema, { tile: tileOf(), outcome })}
        granularity={HOUR}
        timeZone="UTC"
        asked={A_DAY}
      />
    </Provider>,
  )
  expect(screen.getByText('people on the last full day')).toBeTruthy()
  expect(rowsIn(screen.getByRole('table')).map(([day]) => day)).toEqual(['Day', 'Tue, Dec 22', 'Wed, Dec 23'])
})
