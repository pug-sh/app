import { create } from '@bufbuild/protobuf'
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
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  RetentionMeasure,
  RetentionResultSchema,
  SessionMetric,
  TrendSeriesSchema,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { inZone } from '@/test/timezone'

// The tile reads activeProjectTimezoneAtom, which pulls workspace.atoms → api/rpc → transport, and
// that throws at module scope with no VITE_API_BASE_URL. Nothing here reads an RPC atom.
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

it("passes the caller's empty-state condition through to an empty result", () => {
  const { container } = render(
    <Provider store={createStore()}>
      <InsightTileView
        viewMode={DashboardTileViewMode.LINE}
        spec={create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS })}
        result={{ case: 'trends', value: create(TrendsResultSchema) }}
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
  const draw = (events: (typeof signUp | typeof amount)[], value = spent, viewMode = DashboardTileViewMode.TABLE) =>
    render(
      <Provider store={createStore()}>
        <InsightTileView
          tile={create(DashboardTileSchema, { viewMode })}
          spec={create(InsightQuerySpecSchema, {
            insightType: InsightType.RETENTION,
            retentionMeasure: RetentionMeasure.PER_PERSON,
            events,
          })}
          result={events.length < 2 ? pending : { case: 'retention', value }}
          granularity={Granularity.DAY}
          compact
        />
      </Provider>,
    )

  // An assistant can store any view beside any kind.
  it.each([
    ['its own', DashboardTileViewMode.TABLE],
    ["a number's", DashboardTileViewMode.KPI],
    ["a trend's", DashboardTileViewMode.LINE],
  ])('is its table in %s view', (_, viewMode) => {
    draw([signUp, amount], spent, viewMode)
    expect(screen.getByRole('table', { name: 'Sum of amount per person' })).toBeTruthy()
    expect(screen.getAllByText('2.50').length).toBeGreaterThan(0)
  })

  // The second event's filter is the editor's to set.
  it('says that currencies are added up, and offers none of them alone', () => {
    draw([signUp, amount])
    expect(screen.getByText('Amounts in EUR and USD are added up without converting them.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Only/ })).toBeNull()
  })

  it('leaves it to the page to say who counts', () => {
    draw([signUp, amount])
    expect(screen.queryByText(/count too/)).toBeNull()
  })

  it('says what it lacks, and when nobody did the first event', () => {
    const { unmount } = draw([signUp])
    expect(screen.getByText('Pick both events to start')).toBeTruthy()
    unmount()
    draw([signUp, amount], create(RetentionResultSchema, { overall: {} }))
    expect(screen.getByText('Nobody did the first event in this period')).toBeTruthy()
  })

  // A server from before it could add up skips the measure, and says who came back.
  it('says so where the server is too old for it', () => {
    const cameBack = { cohort: at(0).toISOString(), cohortSize: 100, points: [{ value: 25 }] }
    draw([signUp, amount], create(RetentionResultSchema, { series: [{ cohorts: [cameBack] }] }))
    expect(screen.getByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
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
