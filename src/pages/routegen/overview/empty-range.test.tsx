import { create } from '@bufbuild/protobuf'
import { msg } from '@lingui/core/macro'
import { act, render, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const { CrawlerTable } = await import('./crawler-table')
const { TrafficBreakdownPanel } = await import('./traffic-breakdown-panel')
const { DashboardInsightContent } = await import('../dashboards/insight-tile-content')

const day = (from: string, to: string) => ({ from: new Date(`${from}T00:00:00Z`), to: new Date(`${to}T00:00:00Z`) })
const DAY = day('2026-01-01', '2026-01-02')
const YEAR = day('2025-02-01', '2026-01-02')

const waiting: { land: (_: unknown) => void; fail: (_: Error) => void }[] = []

beforeEach(() => {
  waiting.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  query.mockReset().mockImplementation(() => new Promise((land, fail) => waiting.push({ land, fail })))
})

const asked = () => vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0))

const list = (range: typeof DAY) => (
  <TrafficBreakdownPanel
    config={{
      title: msg`Sources`,
      footer: msg`by referrer`,
      tabs: [
        {
          id: 'referrer',
          label: msg`Referrer`,
          source: 'property',
          property: '$referrerDomain',
          metric: AggregationType.TOTAL,
        },
      ],
    }}
    nav={{ kind: 'page_view', name: 'page_view' }}
    range={range}
    granularity={Granularity.DAY}
    queryKeyPrefix="t"
    filters={[]}
    onAddFilter={() => {}}
  />
)

const crawlers = (range: typeof DAY) => (
  <CrawlerTable range={range} granularity={Granularity.DAY} filters={[]} reportsStatusCodes onAddFilter={() => {}} />
)

const chart = (range: typeof DAY) => (
  <DashboardInsightContent
    viewMode={1}
    query={create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
      },
    })}
    defaultTimeRange={TimeRangePreset.LAST_7_DAYS}
    timeRangeOverride={range}
    granularityOverride={Granularity.DAY}
    queryKeyPrefix="tile"
  />
)

it.each([
  ['a ranked list', list, 'topK', 'No data'],
  ['the crawler table', crawlers, 'trends', 'No crawler requests in this period'],
  ['a chart', chart, 'trends', 'No events recorded in this period'],
] as const)("%s never takes an empty day's answer for the year asked next", async (_, tile, result, empty) => {
  const { rerender, container } = render(tile(DAY))
  await asked()
  await act(async () => {
    for (const { land } of waiting.splice(0)) land(create(QueryResponseSchema, { result: { case: result, value: {} } }))
  })
  expect(container.textContent).toContain(empty)

  rerender(tile(YEAR))
  await asked()
  expect(container.textContent).not.toContain(empty)
  expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy()

  await act(async () => {
    for (const { fail } of waiting.splice(0)) fail(new Error('down'))
  })
  expect(container.textContent).not.toContain(empty)
  expect(within(container).getByRole('button', { name: 'Retry' })).toBeTruthy()
})
