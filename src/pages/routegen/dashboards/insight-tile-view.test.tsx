import { clone, create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  AggregationType,
  DataPointSchema,
  FormulaSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryResponse,
  QueryResponseSchema,
  RetentionMeasure,
  RetentionResultSchema,
  SessionMetric,
  TrendSeriesSchema,
  TrendsResultSchema,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { timed } from '@/test/step-timing'
import { inZone } from '@/test/timezone'
import { EIGHT_WEEKS } from '@/test/weekday-hour-answers'

// The tile reads activeProjectTimezoneAtom, which pulls workspace.atoms, then api/rpc, then transport, and that throws
// at module scope with no VITE_API_BASE_URL. Nothing here reads an RPC atom.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { InsightTileView } = await import('./insight-tile-view')
const { compiledThemeAtom, installedThemesAtom, themeModeAtom, themeSelectionAtom } = await import('@/data/theme.atoms')
const { setSeriesPalette } = await import('@/lib/event-colors')
const { activeProjectAtom } = await import('@/data/workspace.atoms')

const EMBER = {
  id: 'installed-ember' as const,
  text: JSON.stringify({
    version: 1,
    name: 'Ember',
    variants: { dark: { data: { events: { page_view: '#ff5f5f' } } } },
  }),
  hash: 'ember',
  installedAt: 0,
  source: 'file' as const,
}

const at = (hour: number) => new Date(Date.UTC(2026, 6, 20, hour))
const result = {
  case: 'trends' as const,
  value: create(TrendsResultSchema, {
    series: [
      create(TrendSeriesSchema, {
        eventKind: 'page_view',
        points: [4, 9, 6].map((value, i) => create(DataPointSchema, { time: timestampFromDate(at(i)), value })),
      }),
    ],
  }),
}

// Two dark themes share a polarity, so a tile whose series colours are cached on anything but the
// theme revision keeps drawing the first theme's line after a switch to the second.
it('re-colours its series when switching between two dark themes', () => {
  const store = createStore()
  store.set(themeModeAtom, 'dark')
  setSeriesPalette(store.get(compiledThemeAtom).data)
  const { container } = render(
    <Provider store={store}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS })}
        result={result}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  const pugDark = store.get(compiledThemeAtom).data.events.page_view.line
  expect(container.innerHTML).toContain(pugDark)

  act(() => {
    store.set(installedThemesAtom, [EMBER])
    store.set(themeSelectionAtom, { light: 'pug', dark: EMBER.id })
    setSeriesPalette(store.get(compiledThemeAtom).data)
  })

  const ember = store.get(compiledThemeAtom).data.events.page_view.line
  expect(ember).not.toBe(pugDark)
  expect(container.innerHTML).toContain(ember)
})

it.each<[MessageInitShape<typeof InsightQuerySpecSchema>, QueryResponse['result']]>([
  [{ insightType: InsightType.TRENDS }, { case: 'trends', value: create(TrendsResultSchema) }],
  [
    {
      insightType: InsightType.RETENTION,
      retentionMeasure: RetentionMeasure.PER_PERSON,
      events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }],
    },
    { case: 'retention', value: create(RetentionResultSchema, { overall: {} }) },
  ],
])("passes the caller's empty-state condition through to an empty result", (spec, result) => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, spec)}
        result={result}
        granularity={Granularity.DAY}
        emptyQualifier="dashboard"
      />
    </Provider>,
  )
  expect(container.textContent).toContain('No events recorded in this period under the dashboard filters')
})

it.each([
  ['an event', { events: [{ event: { kind: 'signup' } }] }, 'Loading chart'],
  ['a session metric', { session: { metric: SessionMetric.SESSIONS } }, 'Loading chart'],
  ['no event', {}, 'Pick an event to start'],
])('tells a pending tile with %s what it is waiting for', (_, fields, hint) => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...fields })}
        result={{ case: undefined, value: undefined }}
        granularity={Granularity.DAY}
        compact
      />
    </Provider>,
  )
  expect(container.textContent).toContain(hint)
})

const settledEmpty = { case: 'trends' as const, value: create(TrendsResultSchema) }
const pending = { case: undefined, value: undefined }

it.each([
  ['a count with data', '19', AggregationType.TOTAL, result],
  ['a count that came back empty', '0', AggregationType.TOTAL, settledEmpty],
  ['an average that came back empty', '–', AggregationType.AVG, settledEmpty],
  ['a count still loading', 'Loading', AggregationType.TOTAL, pending],
])('shows %s on a KPI as %s', (_, shown, aggregation, kpiResult) => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={create(DashboardTileSchema, { viewMode: DashboardTileViewMode.KPI })}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'signup' }, aggregation }],
        })}
        result={kpiResult}
        pending={kpiResult === pending}
        granularity={Granularity.DAY}
      />
    </Provider>,
  )
  expect(container.querySelector('.tabular-nums')?.textContent).toBe(shown)
})

const steps = ['visit', 'signup'].map(eventKind => ({ eventKind, total: 9 }))
const cohorts = [{ cohort: 'Week one', cohortSize: 9, points: [{ time: timestampFromDate(at(0)), value: 1 }] }]
const breakdown = { $os: 'iOS' }
const flow = {
  nodes: [
    { id: '0:visit', label: 'visit', depth: 0 },
    { id: '1:signup', label: 'signup', depth: 1 },
  ],
  links: [{ source: '0:visit', target: '1:signup', value: 9n }],
}

it("names the values of a flow's property", () => {
  const nodes = flow.nodes.map((node, i) => ({ ...node, label: ['IN', 'NP'][i] }))
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.USER_FLOW,
          userFlow: { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$country' },
        })}
        result={create(QueryResponseSchema, { result: { case: 'userFlow', value: { ...flow, nodes } } }).result}
        granularity={Granularity.DAY}
      />
    </Provider>,
  )
  expect(container.textContent).toMatch(/India.*Nepal/)
})

// A tile keeps a number's view when its type changes, and can be saved so.
it.each([
  ['a funnel', InsightType.FUNNEL, { case: 'funnel' as const, value: { series: [{ breakdown, steps }] } }],
  ['a retention', InsightType.RETENTION, { case: 'retention' as const, value: { series: [{ breakdown, cohorts }] } }],
  ['a flow', InsightType.USER_FLOW, { case: 'userFlow' as const, value: flow }],
  ['a ranking', InsightType.TOP_K, { case: 'topK' as const, value: { rows: [{ dimensionValue: 'visit', value: 9 }] } }],
])('draws %s that was a number before', (_, insightType, answer) => {
  const drawn = (viewMode: DashboardTileViewMode) => {
    const { container, unmount } = render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={create(DashboardTileSchema, { viewMode })}
          spec={create(InsightQuerySpecSchema, {
            insightType,
            events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
            breakdowns: [{ property: '$os' }],
            topK: {},
            userFlow: {},
          })}
          result={create(QueryResponseSchema, { result: answer }).result}
          granularity={Granularity.DAY}
        />
      </Provider>,
    )
    const { textContent } = container
    unmount()
    return textContent
  }
  const own = drawn(DashboardTileViewMode.LINE)
  expect(own).toMatch(/visit|iOS/)
  expect(drawn(DashboardTileViewMode.KPI)).toBe(own)
})

it("has a split funnel's largest part first, and the rest of them last", () => {
  const people = { $others: 90, Android: 20, iOS: 30 }
  const series = Object.entries(people).map(([$os, total]) => ({
    breakdown: { $os },
    steps: [{ eventKind: 'visit', total }],
  }))
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.FUNNEL,
          events: [{ event: { kind: 'visit' } }],
          breakdowns: [{ property: '$os' }],
        })}
        result={create(QueryResponseSchema, { result: { case: 'funnel', value: { series } } }).result}
        granularity={Granularity.DAY}
      />
    </Provider>,
  )
  const names = [...container.querySelectorAll('.group [translate="no"]')].map(({ textContent }) => textContent)
  expect(names).toEqual(['iOS', 'Android', '(others)'])
})

// An assistant can store a split without a limit. The server then keeps ten values.
it.each([
  ['nothing', 9, ''],
  ['that there may be more', 10, 'Showing top 10. Additional breakdown values may be hidden.'],
])('says %s under a split into %i values that names no limit', (_, count, notice) => {
  const series = Array.from({ length: count }, (_, i) => ({ breakdown: { $os: `System ${i}` }, steps }))
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.FUNNEL,
          events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
          breakdowns: [{ property: '$os' }],
        })}
        result={create(QueryResponseSchema, { result: { case: 'funnel', value: { series } } }).result}
        granularity={Granularity.DAY}
      />
    </Provider>,
  )
  expect(container.textContent).toContain('System 0')
  expect(container.textContent?.match(/Showing top.*hidden\./)?.[0] ?? '').toBe(notice)
})

it.each([
  ['a trend', InsightType.TRENDS],
  ['a funnel', InsightType.FUNNEL],
  ['a retention grid', InsightType.RETENTION],
  ['a ranking', InsightType.TOP_K],
  ['a flow', InsightType.USER_FLOW],
  ['a map', InsightType.MAP],
])('holds a placeholder while %s loads', (_, insightType) => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, { insightType })}
        result={pending}
        pending
        granularity={Granularity.DAY}
        compact
      />
    </Provider>,
  )
  expect(container.textContent).toBe('Loading')
})

describe('a retention that adds up', () => {
  const signUp = { event: { kind: 'signup' } }
  const amount = { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
  const everyone = { personCount: 100n, values: [1, 2.5], maturePersonCounts: [100n, 100n] }
  const cohorts = [{ cohort: at(0).toISOString(), cohortSize: 100, values: [1, 2.5] }]
  const spent = create(RetentionResultSchema, {
    overall: everyone,
    series: [{ overall: everyone, cohorts }],
    currencyCodes: ['EUR', 'USD'],
  })

  // An assistant can store any view beside any kind.
  it.each([
    ['its own', DashboardTileViewMode.TABLE],
    ["a number's", DashboardTileViewMode.KPI],
    ["a trend's", DashboardTileViewMode.LINE],
  ])('is its table in %s view, with nothing to press and without the lines that are always true', (_, viewMode) => {
    render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={create(DashboardTileSchema, { viewMode })}
          spec={create(InsightQuerySpecSchema, {
            insightType: InsightType.RETENTION,
            retentionMeasure: RetentionMeasure.PER_PERSON,
            events: [signUp, amount],
          })}
          result={{ case: 'retention', value: spent }}
          granularity={Granularity.DAY}
          compact
        />
      </Provider>,
    )
    expect(screen.getByRole('table', { name: 'Sum of amount per person' })).toBeTruthy()
    expect(screen.getAllByText('2.50').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText(/count too/)).toBeNull()
  })
})

// Two Asia/Kolkata days at IST midnight (18:30 UTC the day before), as the server buckets them.
const istDay = (day: number) => timestampFromDate(new Date(Date.UTC(2026, 10, day - 1, 18, 30)))

// Only the public shared page passes a zone in; every other tile reads it off the active project.
it("steps and labels a tile's days in the active project's zone", () => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'ist', reportingTimezone: 'Asia/Kolkata' }))
  // Not the project's zone, so reading the viewer's own zone can't pass for the project's.
  inZone('America/Los_Angeles', () => {
    const { container } = render(
      <Provider store={store}>
        <InsightTileView
          viewMode={DashboardTileViewMode.LINE}
          spec={create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }],
          })}
          result={{
            case: 'trends',
            value: create(TrendsResultSchema, {
              series: [
                create(TrendSeriesSchema, {
                  eventKind: 'page_view',
                  points: [
                    create(DataPointSchema, { time: istDay(11), value: 4 }),
                    create(DataPointSchema, { time: istDay(12), value: 8 }),
                  ],
                }),
              ],
            }),
          }}
          granularity={Granularity.DAY}
          compact
        />
      </Provider>,
    )
    expect(container.textContent).toContain('floor4')
    expect(container.textContent).toContain('Nov 12')
  })
})

// Two events of one kind come back as two series, in whatever order the server grouped them.
it('names two events of one kind in the order the tile lists them', () => {
  const store = createStore()
  const point = (value: number) => create(DataPointSchema, { time: timestampFromDate(at(0)), value })
  const { container } = render(
    <Provider store={store}>
      <InsightTileView
        viewMode={DashboardTileViewMode.TABLE}
        spec={create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [
            { event: { kind: 'click' }, aggregation: AggregationType.UNIQUE_USERS },
            { event: { kind: 'click' }, aggregation: AggregationType.TOTAL },
          ],
        })}
        result={{
          case: 'trends',
          value: create(TrendsResultSchema, {
            series: [
              create(TrendSeriesSchema, { eventIndex: 1, eventKind: 'click', points: [point(40)] }),
              create(TrendSeriesSchema, { eventIndex: 0, eventKind: 'click', points: [point(7)] }),
            ],
          }),
        }}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  const headers = [...container.querySelectorAll('th')].map(cell => cell.textContent?.trim())
  expect(headers.slice(-2)).toEqual(['click', 'click (2)'])
  const cells = [...container.querySelectorAll('tbody tr:first-child td')].map(cell => cell.textContent?.trim())
  expect(cells.slice(-2)).toEqual(['7', '40'])
})

const rows = (visits: number[], signups: number[]) => [
  create(TrendSeriesSchema, {
    eventIndex: 0,
    eventKind: 'visit',
    points: visits.map((value, i) => create(DataPointSchema, { time: timestampFromDate(at(i)), value })),
  }),
  create(TrendSeriesSchema, {
    eventIndex: 1,
    eventKind: 'signup',
    points: signups.map((value, i) => create(DataPointSchema, { time: timestampFromDate(at(i)), value })),
  }),
]

const pair = create(InsightQuerySpecSchema, {
  insightType: InsightType.TRENDS,
  events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
})
const rate = (...expressions: string[]) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [
      { event: { kind: 'visit' }, hidden: true },
      { event: { kind: 'signup' }, hidden: true },
    ],
    formulas: expressions.map(expression => ({ expression })),
  })
const trends = (visits: number[], signups: number[]) => ({
  case: 'trends' as const,
  value: create(TrendsResultSchema, { series: rows(visits, signups) }),
})
const tileOf = (viewMode: DashboardTileViewMode) => create(DashboardTileSchema, { viewMode })

it('shows a KPI its first formula, and compares it with the formula of the previous period', () => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={tileOf(DashboardTileViewMode.KPI)}
        spec={pair}
        tileSpec={rate('B / A * 100', 'A')}
        result={trends([10, 30], [1, 9])}
        compare={{
          series: rows([10, 10], [1, 3]),
          label: 'vs prior day',
          granularity: Granularity.HOUR,
          fillRange: undefined,
        }}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  expect(container.querySelector('.tabular-nums')?.textContent).toBe('25')
  expect(container.querySelector('[translate="no"]')?.textContent).toBe('25.0%')
})

it('shows a formula KPI no figure while it has no answer', () => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={tileOf(DashboardTileViewMode.KPI)}
        spec={pair}
        tileSpec={rate('A + B')}
        result={{ case: undefined, value: undefined }}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  expect(container.querySelector('.tabular-nums')?.textContent).toBe('\u2013')
})

describe('a tile of a measure that only the server can total', () => {
  const { TOTAL, PERCENTILE } = AggregationType
  const { KPI, LINE } = DashboardTileViewMode
  const median = (kind: string) => ({
    event: { kind },
    aggregation: PERCENTILE,
    aggregationProperty: 'amount',
    percentile: 50,
  })
  const inOneLine = { ...median(''), combineKinds: true }
  const count = { event: { kind: 'signup' }, aggregation: TOTAL }
  const country = { breakdowns: [{ property: '$country' }] }
  const drawn = (
    viewMode: DashboardTileViewMode,
    asked: MessageInitShape<typeof InsightQuerySpecSchema>,
    totals: (number | undefined)[],
    formula?: string,
  ) => {
    const spec = create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...asked })
    const tileSpec = clone(InsightQuerySpecSchema, spec)
    if (formula) tileSpec.formulas = [create(FormulaSchema, { expression: formula })]
    const series = totals.map((total, eventIndex) =>
      create(TrendSeriesSchema, {
        eventIndex: Math.min(eventIndex, spec.events.length - 1),
        eventKind: 'purchase',
        total,
        points: [5, 40].map((value, i) => ({ time: timestampFromDate(at(i)), value })),
      }),
    )
    const { container } = render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={tileOf(viewMode)}
          spec={spec}
          tileSpec={tileSpec}
          result={{ case: 'trends', value: create(TrendsResultSchema, { series }) }}
          granularity={Granularity.HOUR}
        />
      </Provider>,
    )
    return container
  }

  it.each([
    ['as a number', KPI],
    ['as a chart', LINE],
  ])('is not shown %s where the server is too old for it', (_, viewMode) => {
    const { textContent } = drawn(viewMode, { events: [median('purchase')] }, [undefined])
    expect(textContent).toBe("This server doesn't support this kind of chart yet")
  })

  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, string | undefined, string]>([
    ['of a split event', { events: [median('purchase')], ...country }, undefined, 'Needs one event and no breakdown'],
    ['beside a second event', { events: [count, median('purchase')] }, undefined, 'Needs one event and no breakdown'],
    ['of any event, by kind', { events: [median('')] }, undefined, 'Needs one event and no breakdown'],
    ['of any event, split', { events: [inOneLine], ...country }, undefined, 'Needs one event and no breakdown'],
    ['in a formula that is split', { events: [median('purchase'), count], ...country }, 'A / B', 'Needs no breakdown'],
    ['in a formula of any event', { events: [median(''), count] }, 'A / B', 'Needs one event and no breakdown'],
  ])('says why it has no number %s', (_, asked, formula, reason) => {
    expect(drawn(KPI, asked, [12, 7], formula).textContent).toBe(reason)
    expect(drawn(LINE, asked, [12, 7], formula).textContent).not.toContain(reason)
  })

  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, string | undefined, string]>([
    ['one event', { events: [median('purchase')] }, undefined, '12'],
    ['any event in one line', { events: [inOneLine] }, undefined, '12'],
    ['a formula', { events: [median('purchase'), count] }, 'A * 2', '24'],
    ['a formula of any event in one line', { events: [inOneLine, count] }, 'A * 2', '24'],
    ['a split formula that leaves it out', { events: [median('purchase'), count], ...country }, 'B', '45'],
    ['a formula that leaves any event out', { events: [median(''), count] }, 'B', '45'],
  ])('is a number for %s', (_, asked, formula, figure) => {
    const totals = asked.events?.length === 1 ? [12] : [12, 7]
    expect(drawn(KPI, asked, totals, formula).querySelector('.tabular-nums')?.textContent).toBe(figure)
  })

  it.each([
    ['itself', undefined],
    ['a formula of it', 'A'],
  ])('has slices without a total or a share in a pie of %s', (_, expression) => {
    const spec = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [median('purchase')],
      ...country,
    })
    const tileSpec = clone(InsightQuerySpecSchema, spec)
    if (expression) {
      tileSpec.formulas = [create(FormulaSchema, { expression })]
      tileSpec.events[0].hidden = true
    }
    const split = ($country: string, total: number) => ({
      eventKind: 'purchase',
      breakdown: { $country },
      total,
      points: [{ time: timestampFromDate(at(0)), value: 5 }],
    })
    const series = [split('DE', 30), split('FR', 12)]
    const { container } = render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={tileOf(DashboardTileViewMode.PIE)}
          spec={spec}
          tileSpec={tileSpec}
          result={{ case: 'trends', value: create(TrendsResultSchema, { series }) }}
          granularity={Granularity.HOUR}
        />
      </Provider>,
    )
    expect(container.querySelectorAll('[data-pie-slice]')).toHaveLength(2)
    expect(container.textContent).toContain('30')
    expect(container.textContent).not.toMatch(/42|total|%/)
  })

  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>]>([
    ['a split event', { events: [count], ...country }],
    ['two events', { events: [count, count] }],
    ['any event', { events: [{ event: { kind: '' }, aggregation: TOTAL }] }],
  ])('leaves the number of %s alone where each line is a count', (_, asked) => {
    const lines = [undefined, undefined]
    expect(drawn(KPI, asked, lines).querySelector('.tabular-nums')?.textContent).toBe('90')
  })
})

it('draws a formula with no value or a zero while its events have data', () => {
  for (const [visits, signups] of [
    [
      [10, 30],
      [0, 0],
    ],
    [
      [0, 0],
      [3, 7],
    ],
  ]) {
    const { container, unmount } = render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={tileOf(DashboardTileViewMode.LINE)}
          spec={pair}
          tileSpec={rate('B / A')}
          result={trends(visits, signups)}
          granularity={Granularity.HOUR}
        />
      </Provider>,
    )
    expect(container.textContent).not.toContain('No events recorded')
    unmount()
  }
})

it('draws the previous period of a formula through the same formula', async () => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={tileOf(DashboardTileViewMode.LINE)}
        spec={pair}
        tileSpec={rate('B / A * 100')}
        result={trends([10, 30], [1, 9])}
        compare={{
          series: rows([10, 10], [20, 20]),
          label: 'vs prior day',
          granularity: Granularity.HOUR,
          fillRange: undefined,
        }}
        comparePrior
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  await act(() => new Promise(resolve => setTimeout(resolve, 1000)))
  // The prior window's formula is 200 in both buckets, where its visits alone would be 10.
  const labels = [...container.querySelectorAll('span')].map(span => Number(span.textContent?.trim()))
  expect(Math.max(...labels.filter(Number.isFinite))).toBeGreaterThanOrEqual(200)
})

it('draws a formula with a value while its events have none', () => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={tileOf(DashboardTileViewMode.LINE)}
        spec={pair}
        tileSpec={rate('A + 1')}
        result={trends([0, 0], [0, 0])}
        granularity={Granularity.HOUR}
      />
    </Provider>,
  )
  expect(container.textContent).not.toContain('No events recorded')
})

it('captions no previous period where its formula has no value', () => {
  const onComparisonCaption = vi.fn()
  render(
    <Provider store={createStore()}>
      <InsightTileView
        tile={tileOf(DashboardTileViewMode.LINE)}
        spec={pair}
        tileSpec={rate('B / A')}
        result={trends([10, 30], [1, 9])}
        compare={{
          series: rows([0, 0], [4, 4]),
          label: 'vs prior day',
          granularity: Granularity.HOUR,
          fillRange: undefined,
        }}
        comparePrior
        granularity={Granularity.HOUR}
        onComparisonCaption={onComparisonCaption}
      />
    </Provider>,
  )
  expect(onComparisonCaption).not.toHaveBeenCalledWith('line')
})

describe('a saved event', () => {
  const { TRENDS, FUNNEL, WEEKDAY_HOUR } = InsightType
  const points = [create(DataPointSchema, { time: timestampFromDate(at(0)), value: 4 })]
  const answers: Record<string, MessageInitShape<typeof QueryResponseSchema>['result']> = {
    'a trend': { case: 'trends', value: { series: [{ eventKind: SIGNED_UP_KIND, points }] } },
    // Below a funnel's steps their names are drawn only where it has a width, but not in the table of their times.
    'a funnel with its times': {
      case: 'funnel',
      value: {
        series: [
          {
            steps: [
              { eventKind: 'page_view', total: 12 },
              { eventKind: SIGNED_UP_KIND, total: 3, timing: timed([8, 9, 10]) },
            ],
          },
        ],
      },
    },
    'the hours of a week': { case: 'weekdayHour', value: EIGHT_WEEKS },
    'a number that waits': { case: 'trends', value: {} },
  }
  const show = (chart: string, insightType: InsightType, viewMode: DashboardTileViewMode, unseen?: string[]) => {
    const { result, eventNames } = create(QueryResponseSchema, {
      result: answers[chart],
      eventNames: { [SIGNED_UP_KIND]: 'Signed up' },
    })
    return render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={create(DashboardTileSchema, { viewMode })}
          spec={create(InsightQuerySpecSchema, {
            insightType,
            events: (insightType === FUNNEL ? ['page_view', SIGNED_UP_KIND] : [SIGNED_UP_KIND]).map(kind => ({
              event: { kind },
            })),
          })}
          result={result}
          eventNames={eventNames}
          granularity={Granularity.HOUR}
          unseen={unseen}
        />
      </Provider>,
    ).container
  }

  it.each([
    ['a trend', TRENDS, DashboardTileViewMode.TABLE, undefined],
    ['a funnel with its times', FUNNEL, DashboardTileViewMode.BAR_GROUPED, undefined],
    ['the hours of a week', WEEKDAY_HOUR, DashboardTileViewMode.WEEKDAY_HOUR, undefined],
    ['a number that waits', TRENDS, DashboardTileViewMode.KPI, [SIGNED_UP_KIND]],
  ])('has its name in %s, and not its id', (chart, insightType, viewMode, unseen) => {
    const { textContent } = show(chart, insightType, viewMode, unseen)
    expect(textContent).toContain('Signed up')
    expect(textContent).not.toContain('@')
  })
})
