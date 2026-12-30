import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { AggregationType, Granularity, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

const { query, getFilterSchema, trackEvent } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  trackEvent: vi.fn(),
}))

vi.mock('@/analytics/pug', () => ({
  trackEvent,
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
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
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

// Its picture is drawn on a canvas, which happy-dom has none of.
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => <span>Share</span> }))

const Insights = (await import('./index.page')).default

const { AVG, PERCENTILE, DISTINCT } = AggregationType
const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
// From a Wednesday to a Friday, so that the three days before them are the previous period.
const DAYS = [`gr=${Granularity.DAY}`, `tf=${jan(7).getTime()}`, `tt=${jan(10).getTime() - 1}`]

// The days of a purchase's amounts, and what the server says for all of them.
const answer = (values: number[], total?: number, from = 7) =>
  create(QueryResponseSchema, {
    result: {
      case: 'trends',
      value: {
        series: [
          {
            eventKind: 'purchase',
            total,
            points: values.map((value, day) => ({ time: timestampFromDate(jan(from + day)), value })),
          },
        ],
      },
    },
  })

const ACTIONS = ['Download CSV', 'Share', 'Add to dashboard']

const open = (measure: object, ...params: string[]) => {
  const row = { kind: 'purchase', filters: [], aggregationProperty: 'amount', ...measure }
  const search = [`ef=${encodeURIComponent(JSON.stringify([row]))}`, ...DAYS, ...params].join('&')
  window.history.replaceState(null, '', `/insights?${search}`)
  return render(<Insights />)
}

beforeEach(() => {
  const number = { valueType: PropertyValueType.FLOAT, eventKinds: ['purchase'] }
  getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'purchase' }],
      customPropertyKeys: [
        { name: 'amount', ...number },
        { name: 'coupon', ...number, valueType: PropertyValueType.STRING },
      ],
    }),
  )
  query.mockReset().mockResolvedValue(answer([4, 90, 5], 7))
})

// A day without purchases has no average, so it must not count as a 0 in one view only.
it('has the same average over candles as over a line', async () => {
  query.mockResolvedValue(answer([40], undefined, 8))
  open({ aggregation: AVG })
  const figures = () => screen.getByText('min').closest('.min-w-0')?.textContent
  await screen.findByText('min')
  const overLine = figures()
  expect(overLine).toContain('purchase40')

  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  fireEvent.click(screen.getByRole('button', { name: 'Candlestick' }))
  expect(await screen.findByText(/^One candle per week/)).toBeTruthy()
  expect(figures()).toBe(overLine)
})

describe('a measure that only the server can total', () => {
  it("has the server's total over the chart", async () => {
    open({ aggregation: PERCENTILE, percentile: 50 })
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
    expect(query.mock.calls[0][0].spec.events[0]).toMatchObject({
      aggregation: PERCENTILE,
      aggregationProperty: 'amount',
      percentile: 50,
    })
    expect(await screen.findByText('peak')).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.queryByText('33')).toBeNull()
    for (const action of ACTIONS) expect(screen.getByText(action)).toBeTruthy()
  })

  // Such a server doesn't know the measure, skips it, and counts the events. A tile would become a count too.
  it('is not shown, or put on a dashboard, where the server is too old for it', async () => {
    query.mockResolvedValue(answer([4, 90, 5]))
    open({ aggregation: PERCENTILE, percentile: 50 })
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    expect(screen.queryByText('peak')).toBeNull()
    for (const action of ACTIONS) expect(screen.queryByText(action)).toBeNull()
  })

  // An event of our own holds categories and counts, and nothing that somebody typed.
  it('tells our own analytics what kind it is, not which percentile or of what', async () => {
    trackEvent.mockClear()
    open({ aggregation: PERCENTILE, percentile: 62.5 })
    await waitFor(() => expect(trackEvent).toHaveBeenCalled())
    const [name, properties] = trackEvent.mock.calls[0]
    expect([name, properties.measures]).toEqual(['insight_queried', 'other_percentile'])
    expect(JSON.stringify(properties)).not.toMatch(/62|amount|purchase/)
  })

  it('draws a fall to no different values at all against the days before', async () => {
    query
      .mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'trends', value: {} } }))
      .mockResolvedValueOnce(answer([3, 2, 4], 6, 4))
    open({ aggregation: DISTINCT }, 'compare=prior')
    expect(await screen.findByText('Dashed line is the previous period')).toBeTruthy()
    expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  })
})
