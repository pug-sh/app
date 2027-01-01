import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  RetentionMeasure,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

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
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Insights = (await import('./index.page')).default
const { DataTab } = await import('../dashboards/panels/data-tab')
const { insightsSearchFromSpec } = await import('@/lib/insights-link')

const { TRENDS, FUNNEL, RETENTION, TOP_K, MAP, USER_FLOW } = InsightType
const { SUM, PERCENTILE, DISTINCT } = AggregationType
const WEEK = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-08T00:00:00Z') }

// Events carry a browser and an amount. A plan and seats are only known of people.
const SCHEMA = create(GetFilterSchemaResponseSchema, {
  events: [{ name: 'purchase' }],
  autoPropertyKeys: [{ name: '$browser', valueType: PropertyValueType.STRING, count: 9n }],
  customPropertyKeys: [{ name: 'amount', valueType: PropertyValueType.FLOAT, count: 9n }],
  profilePropertyKeys: [
    { name: 'plan', valueType: PropertyValueType.STRING },
    { name: 'seats', valueType: PropertyValueType.INTEGER },
  ],
})

beforeEach(() => {
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(SCHEMA)
})

// The two places a chart is put together in, opened on a saved one. Each returns what the chart asks for by now.
const openOnThePage = (spec: InsightQuerySpec) => {
  window.history.replaceState(null, '', `/insights?${insightsSearchFromSpec(spec, WEEK, Granularity.DAY)}`)
  render(<Insights />)
  return (): InsightQuerySpec => query.mock.lastCall?.[0].spec
}

const openInATile = (spec: InsightQuerySpec) => {
  let saved = spec
  // A store of its own, since the project's properties stay in one.
  render(
    <Provider>
      <DataTab
        tile={create(DashboardTileSchema, { id: 'tile-1', content: { case: 'insight', value: { spec } } })}
        onPatch={({ content }) => {
          if (content?.case === 'insight' && content.value.spec) saved = content.value.spec
        }}
      />
    </Provider>,
  )
  return () => saved
}

const openList = (text: string) => fireEvent.click(screen.getByText(text).closest('button') as HTMLElement)
const offered = () =>
  screen.queryAllByRole('option').map(option => option.querySelector('[translate="no"]')?.textContent)

const returnOn = (spend: { amountProperty?: string; breakdownProperties?: string[] }) => ({
  insightType: RETENTION,
  retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
  events: [
    { event: { kind: 'visit' } },
    { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'total' },
  ],
  retentionSpend: { event: { kind: 'ad_spend' }, amountProperty: 'cost', ...spend },
})

// Every list of properties but a filter's, each on a chart that uses one of a person's.
const LISTS: {
  list: string
  spec: MessageInitShape<typeof InsightQuerySpecSchema>
  uses: (spec: InsightQuerySpec) => string | undefined
  opener: string
  // Without a name where it is no property.
  offers: (string | undefined)[]
}[] = [
  {
    list: 'a split',
    spec: { insightType: TRENDS, events: [{ event: { kind: 'purchase' } }], breakdowns: [{ property: 'plan' }] },
    uses: spec => spec.breakdowns.at(-1)?.property,
    opener: 'Breakdown',
    offers: ['$browser', 'amount'],
  },
  {
    list: "an event's number",
    spec: {
      insightType: TRENDS,
      events: [{ event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'seats' }],
    },
    uses: spec => spec.events[0].aggregationProperty,
    opener: 'seats',
    offers: ['amount'],
  },
  {
    list: "an event's median",
    spec: {
      insightType: TRENDS,
      events: [{ event: { kind: 'purchase' }, aggregation: PERCENTILE, aggregationProperty: 'seats', percentile: 50 }],
    },
    uses: spec => spec.events[0].aggregationProperty,
    opener: 'seats',
    offers: ['amount'],
  },
  {
    list: "an event's different values",
    spec: {
      insightType: TRENDS,
      events: [{ event: { kind: 'purchase' }, aggregation: DISTINCT, aggregationProperty: 'plan' }],
    },
    uses: spec => spec.events[0].aggregationProperty,
    opener: 'plan',
    offers: ['$browser', 'amount'],
  },
  {
    list: 'what a funnel counts once per',
    spec: { insightType: FUNNEL, events: [{ event: { kind: 'purchase' } }], sameProperties: ['plan'] },
    uses: spec => spec.sameProperties[0],
    opener: 'plan',
    offers: [undefined, 'amount', '$browser'],
  },
  {
    list: 'a ranking',
    spec: { insightType: TOP_K, topK: { dimension: TopKQuery_Dimension.PROPERTY, property: 'plan' } },
    uses: spec => spec.topK?.property,
    opener: 'plan',
    offers: ['$browser', 'amount'],
  },
  {
    list: "a ranking's number",
    spec: {
      insightType: TOP_K,
      topK: { dimension: TopKQuery_Dimension.EVENT_KIND, metric: SUM, metricProperty: 'seats' },
    },
    uses: spec => spec.topK?.metricProperty,
    opener: 'seats',
    offers: ['amount'],
  },
  {
    list: "a map's number",
    spec: { insightType: MAP, map: { metric: SUM, metricProperty: 'seats' } },
    uses: spec => spec.map?.metricProperty,
    opener: 'seats',
    offers: ['amount'],
  },
  {
    list: "a user flow's step",
    spec: { insightType: USER_FLOW, userFlow: { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: 'plan' } },
    uses: spec => spec.userFlow?.nodeProperty,
    opener: 'plan',
    offers: ['$browser', 'amount'],
  },
  {
    list: "an ad's cost",
    spec: returnOn({ amountProperty: 'seats' }),
    uses: spec => spec.retentionSpend?.amountProperty,
    opener: 'seats',
    offers: ['amount'],
  },
  {
    list: "what of an ad's spend stands for a split",
    spec: { ...returnOn({ breakdownProperties: ['plan'] }), breakdowns: [{ property: '$utmCampaign' }] },
    uses: spec => spec.retentionSpend?.breakdownProperties[0],
    opener: 'plan',
    offers: ['$browser', 'amount'],
  },
]

describe.each([
  { place: 'on the Insights page', open: openOnThePage },
  { place: "in a dashboard's tile", open: openInATile },
])('picking a property $place', ({ open }) => {
  // The server is sent only a name, and looks for it on the events.
  it.each(LISTS)("offers none of a person's for $list", async ({ spec, opener, offers }) => {
    open(create(InsightQuerySpecSchema, spec))
    openList(opener)
    await waitFor(() => expect(offered()).toEqual(offers))
  })

  it.each(LISTS)('keeps the one saved for $list until another is picked', async ({ spec, uses, opener }) => {
    const saved = create(InsightQuerySpecSchema, spec)
    const name = uses(saved) as string
    const asked = open(saved)
    await waitFor(() => expect(uses(asked())).toBe(name))
    expect(screen.getByText(name)).toBeTruthy()

    openList(opener)
    fireEvent.click(await screen.findByRole('option', { name: /^amount/ }))
    await waitFor(() => expect(uses(asked())).toBe('amount'))
  })

  // They choose its people, whatever the second event holds.
  it.each([
    ['adds up', { retentionMeasure: RetentionMeasure.PER_PERSON }],
    ['says who came back then or later', { retentionMeasure: RetentionMeasure.CAME_BACK_ON_OR_AFTER }],
    ['says who came back by 24-hour days', { retentionRollingDays: true }],
  ])("offers the first event's properties for the filters of a retention that %s", async (_, asks) => {
    const ofSignUp = create(GetFilterSchemaResponseSchema, {
      customPropertyKeys: [{ name: 'referral', valueType: PropertyValueType.STRING }],
    })
    getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
      eventKind === 'signup' ? ofSignUp : SCHEMA,
    )
    const events = [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }]
    open(create(InsightQuerySpecSchema, { insightType: RETENTION, ...asks, events }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Filter' }).at(-1) as HTMLElement)
    await waitFor(() => expect(offered()).toEqual(['referral', 'plan', 'seats']))
  })

  // Whatever the chart counts. A purchase has no page.
  it('offers where visits began for the filters of the whole chart, and for none of an event', async () => {
    const website = create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'purchase' }, { name: 'page_view' }],
      autoPropertyKeys: [{ name: '$pathname', valueType: PropertyValueType.STRING, count: 9n }],
    })
    getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) => (eventKind ? SCHEMA : website))
    open(create(InsightQuerySpecSchema, { insightType: TRENDS, events: [{ event: { kind: 'purchase' } }] }))

    const [ofEvent, ofChart] = screen.getAllByRole('button', { name: 'Filter' })
    fireEvent.click(ofChart)
    expect(await screen.findByRole('option', { name: 'Entry page' })).toBeTruthy()
    fireEvent.click(ofChart)
    await waitFor(() => expect(offered()).toEqual([]))

    fireEvent.click(ofEvent)
    await waitFor(() => expect(offered()).toContain('$browser'))
    expect(screen.queryByRole('option', { name: 'Entry page' })).toBeNull()
  })

  // Nobody does an ad's spend, so the server refuses one of a person's on it.
  it("offers none of a person's for the filters of an ad's spend", async () => {
    open(create(InsightQuerySpecSchema, returnOn({})))
    const [, , ofSpend] = screen.getAllByRole('button', { name: 'Filter' })
    fireEvent.click(ofSpend)
    await waitFor(() => expect(offered()).toEqual(['$browser', 'amount']))
  })
})

it("offers a person's properties for a filter, on an event as on the whole chart", async () => {
  openOnThePage(create(InsightQuerySpecSchema, { insightType: TRENDS, events: [{ event: { kind: 'purchase' } }] }))

  const filters = screen.getAllByRole('button', { name: 'Filter' })
  expect(filters).toHaveLength(2)
  for (const filter of filters) {
    fireEvent.click(filter)
    await waitFor(() => expect(offered()).toEqual(['$browser', 'amount', 'plan', 'seats']))
    fireEvent.click(filter)
    await waitFor(() => expect(offered()).toEqual([]))
  }
})
