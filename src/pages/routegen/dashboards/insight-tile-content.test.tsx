import { clone, create } from '@bufbuild/protobuf'
import { durationMs, timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
  RetentionMeasure,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { eventsAsked, peopleAsked } from '@/test/events-asked'
import { giveSizes } from '@/test/lay-out'
import { markerOf, middleOf, personNote, plotOf, trendsOf, weekAfter } from '@/test/note-charts'
import { RETURN_BY_CAMPAIGN, ROLLING_DAYS } from '@/test/retention-answers'

const { query, list, compare } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn(), compare: vi.fn() }))

const WIDTH = 800

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: WIDTH, height: 300 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list, compare }) }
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
const { applyDashboardFilters } = await import('./dashboard-filters')

const DAY = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-02T00:00:00Z') }
const DAY_MS = 86_400_000
// A rolling day picked at half past, which the tile sends from the hour.
const ROLLING = { from: new Date('2026-01-01T00:30:00Z'), to: new Date('2026-01-02T00:30:00Z') }

const startsAsked = () =>
  query.mock.calls.map(([request]) => timestampDate(request.timeRange.from).toISOString()).sort()

const QUERY = create(QueryRequestSchema, {
  spec: {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'crawler_request' }, aggregation: AggregationType.TOTAL }],
    breakdowns: [{ property: '$crawler_category' }],
  },
})

// Two stacked series in one hour, as a crawler chart split by purpose gets them.
const requestsAt = (hour: string) => {
  const time = timestampFromDate(new Date(hour))
  return create(QueryResponseSchema, {
    result: {
      case: 'trends',
      value: {
        series: [
          { eventKind: 'crawler_request', breakdown: { $crawler_category: 'training' }, points: [{ time, value: 14 }] },
          { eventKind: 'crawler_request', breakdown: { $crawler_category: 'search' }, points: [{ time, value: 1 }] },
        ],
      },
    },
  })
}

const barWidths = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('g.series-bar rect')).map(rect =>
    Number.parseFloat(rect.getAttribute('width') ?? ''),
  )

const tile = (range: typeof DAY, granularity = Granularity.HOUR, query = QUERY, refreshes?: number) => (
  <DashboardInsightContent
    query={query}
    defaultTimeRange={undefined}
    timeRangeOverride={range}
    granularityOverride={granularity}
    viewMode={DashboardTileViewMode.BAR_STACKED}
    queryKeyPrefix="test-tile"
    compact
    lightMetrics
    refreshes={refreshes}
  />
)

// The backend drops empty buckets, so without the range the one hour holding data would be the whole axis and
// its bar would take half the plot.
describe('a tile whose data lands in one hour', () => {
  beforeEach(() => {
    query.mockReset().mockImplementation(async () => requestsAt('2026-01-01T07:00:00Z'))
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })

  it("draws it as one of the range's 24 hours", async () => {
    const { container } = render(tile(DAY))

    await waitFor(() => expect(barWidths(container).length).toBeGreaterThan(0))
    for (const width of barWidths(container)) {
      expect(width).toBeGreaterThan(WIDTH / 48)
      expect(width).toBeLessThan(WIDTH / 24)
    }
  })

  // A result stays up while the next one loads. Drawn on the next query's days, it reads as days of nothing.
  it('draws each result on the range and granularity it answers', async () => {
    const { container, rerender } = render(tile(DAY))
    await waitFor(() => expect(barWidths(container).length).toBeGreaterThan(0))
    const hourly = barWidths(container)

    let land: (response: unknown) => void = () => {}
    query.mockImplementation(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    rerender(tile({ from: new Date('2025-12-26T00:00:00Z'), to: DAY.to }, Granularity.DAY))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect((query.mock.calls[1][0] as QueryRequest).granularity).toBe(Granularity.DAY)
    expect(barWidths(container)).toEqual(hourly)

    await act(async () => land(requestsAt('2026-01-01T00:00:00Z')))
    await waitFor(() => {
      expect(barWidths(container).length).toBeGreaterThan(0)
      expect(Math.min(...barWidths(container))).toBeGreaterThan(WIDTH / 24)
    })
    for (const width of barWidths(container)) expect(width).toBeLessThan(WIDTH / 7)
  })

  const shownTile = (onShown: () => void, range: typeof DAY, granularity: Granularity, filters?: ActiveFilter[]) => (
    <DashboardInsightContent
      query={create(QueryRequestSchema, { spec: applyDashboardFilters(QUERY.spec, filters ?? []) })}
      filters={filters}
      defaultTimeRange={undefined}
      timeRangeOverride={range}
      granularityOverride={granularity}
      viewMode={DashboardTileViewMode.LINE}
      queryKeyPrefix="test-tile"
      onShown={onShown}
    />
  )
  const week = { from: new Date('2025-12-26T00:00:00Z'), to: DAY.to }

  // What names the chart (Share's label, the menu's links) names the result on screen, at the range picked for it.
  it('reports the range picked for the result on screen, until the next one lands', async () => {
    const onShown = vi.fn()
    const { rerender } = render(shownTile(onShown, ROLLING, Granularity.HOUR))
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith({ range: ROLLING, granularity: Granularity.HOUR }))

    let land: (response: unknown) => void = () => {}
    query.mockImplementation(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    rerender(shownTile(onShown, week, Granularity.DAY))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(onShown).toHaveBeenLastCalledWith({ range: ROLLING, granularity: Granularity.HOUR })

    await act(async () => land(requestsAt('2026-01-01T00:00:00Z')))
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith({ range: week, granularity: Granularity.DAY }))
  })

  // A board's new filter is in the query at once, and on the chart only when its result lands.
  it('reports the filters of the result on screen, until the next one lands', async () => {
    const onShown = vi.fn()
    const from = (country: string) => [createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, country)]
    const shown = (filters: ActiveFilter[]) => ({ range: DAY, granularity: Granularity.HOUR, filters })
    const [india, france] = [from('IN'), from('FR')]
    const { rerender } = render(shownTile(onShown, DAY, Granularity.HOUR, india))
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith(shown(india)))

    let land: (response: unknown) => void = () => {}
    query.mockImplementation(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    rerender(shownTile(onShown, DAY, Granularity.HOUR, france))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(onShown).toHaveBeenLastCalledWith(shown(india))

    await act(async () => land(requestsAt('2026-01-01T07:00:00Z')))
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith(shown(france)))
  })

  // The error stands where the result was, so nothing goes by that result's range any more.
  it('reports none on screen once the next one fails', async () => {
    const onShown = vi.fn()
    const { rerender } = render(shownTile(onShown, ROLLING, Granularity.HOUR))
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith({ range: ROLLING, granularity: Granularity.HOUR }))

    query.mockRejectedValue(new ConnectError('The query took too long.', Code.ResourceExhausted))
    rerender(shownTile(onShown, week, Granularity.DAY))
    expect(await screen.findByText(/took too long/)).toBeDefined()
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith(undefined))
  })

  // An average's empty hours have no value. Drawn under the next query's count, it would gain 23 zero hours.
  it('keeps a result to the fill rule of the query it answers', async () => {
    const purchases = (aggregation: AggregationType) =>
      create(QueryRequestSchema, {
        spec: {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'purchase' }, aggregation, aggregationProperty: 'amount' }],
        },
      })
    const time = timestampFromDate(new Date('2026-01-01T07:00:00Z'))
    query.mockImplementation(async () =>
      create(QueryResponseSchema, {
        result: { case: 'trends', value: { series: [{ eventKind: 'purchase', points: [{ time, value: 30 }] }] } },
      }),
    )
    const { container, rerender } = render(tile(DAY, Granularity.HOUR, purchases(AggregationType.AVG)))
    await waitFor(() => expect(barWidths(container).length).toBeGreaterThan(0))
    const average = barWidths(container)

    query.mockImplementation(() => new Promise(() => {}))
    rerender(tile(DAY, Granularity.HOUR, purchases(AggregationType.TOTAL)))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(barWidths(container)).toEqual(average)
  })

  it("counts the range's empty hours in an average, though its axis starts at the first with data", async () => {
    const [total, average] = [AggregationType.TOTAL, AggregationType.AVG].map(aggregation => ({
      event: { kind: 'purchase' },
      aggregation,
      aggregationProperty: 'amount',
    }))
    const points = [{ time: timestampFromDate(new Date('2026-01-01T02:00:00Z')), value: 60 }]
    const series = [0, 1].map(eventIndex => ({ eventKind: 'purchase', eventIndex, points }))
    query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          viewMode: DashboardTileViewMode.TABLE,
          visualization: { rollingWindow: 4 },
        })}
        query={create(QueryRequestSchema, { spec: { insightType: InsightType.TRENDS, events: [total, average] } })}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-average"
      />,
    )
    const cells = await screen.findAllByRole('cell')
    expect(cells.map(cell => cell.textContent)).toEqual([expect.stringContaining('02:00'), '20', '60'])
  })

  // Two click rows draw apart in two colours. Read against the next query's one row, they would share one.
  it('colours a result by the query it answers', async () => {
    const clicks = (...aggregations: AggregationType[]) =>
      create(QueryRequestSchema, {
        spec: {
          insightType: InsightType.TRENDS,
          events: aggregations.map(aggregation => ({ event: { kind: 'click' }, aggregation })),
        },
      })
    const time = timestampFromDate(new Date('2026-01-01T07:00:00Z'))
    query.mockImplementation(async () =>
      create(QueryResponseSchema, {
        result: {
          case: 'trends',
          value: {
            series: [
              { eventIndex: 0, eventKind: 'click', points: [{ time, value: 7 }] },
              { eventIndex: 1, eventKind: 'click', points: [{ time, value: 40 }] },
            ],
          },
        },
      }),
    )
    const fills = (container: HTMLElement) =>
      new Set(Array.from(container.querySelectorAll('g.series-bar rect')).map(rect => rect.getAttribute('fill')))
    const { container, rerender } = render(
      tile(DAY, Granularity.HOUR, clicks(AggregationType.UNIQUE_USERS, AggregationType.TOTAL)),
    )
    await waitFor(() => expect(fills(container).size).toBe(2))
    const drawn = fills(container)

    query.mockImplementation(() => new Promise(() => {}))
    rerender(tile(DAY, Granularity.HOUR, clicks(AggregationType.TOTAL)))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(fills(container)).toEqual(drawn)
  })

  // One from a chart of other events is fainter.
  it('keeps its notes to the query it answers', async () => {
    const launch = personNote('Launch', '2026-01-01T07:10:00Z', { chartQuery: trendsOf('signup') })
    list.mockResolvedValue(create(ListResponseSchema, { annotations: [launch] }))
    const isMuted = (chip: HTMLElement) => markerOf(chip).querySelector('img')?.classList.contains('opacity-60')
    const signups = create(QueryRequestSchema, { spec: trendsOf('signup') })
    const { rerender } = render(tile(DAY))
    // Its bars are drawn in before its notes are.
    const chip = await screen.findByRole('button', { name: /^Launch/ }, { timeout: 5000 })
    expect(isMuted(chip)).toBe(true)

    let land: (response: unknown) => void = () => {}
    query.mockImplementation(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    rerender(tile(DAY, Granularity.HOUR, signups))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(isMuted(chip)).toBe(true)

    await act(async () => land(requestsAt('2026-01-01T07:00:00Z')))
    await waitFor(() => expect(isMuted(screen.getByRole('button', { name: /^Launch/ }))).toBe(false))
  })

  // The name an Overview tile goes by is in no query, and neither is a tile's unit.
  describe('an opened note', () => {
    const { CURRENCY_USD, PERCENT_OF_HUNDRED } = VisualizationOptions_YAxisFormat
    const launch = personNote('Launch', '2026-01-01T07:10:00Z', { chartQuery: trendsOf('purchase') })
    const signups = create(QueryRequestSchema, { spec: trendsOf('signup') })

    const named = (seriesLabel: string, yAxisFormat: VisualizationOptions_YAxisFormat, query = QUERY) => (
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          viewMode: DashboardTileViewMode.BAR_STACKED,
          visualization: { yAxisFormat },
        })}
        query={query}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-tile"
        seriesLabel={seriesLabel}
      />
    )
    // What it calls the figure, and what that was after it.
    const says = () => {
      const drawer = within(screen.getByRole('dialog'))
      return [drawer.getByRole('heading', { level: 3 }), drawer.getByRole('definition')].map(each => each.textContent)
    }
    const openOnRevenue = async () => {
      list.mockResolvedValue(create(ListResponseSchema, { annotations: [launch] }))
      compare.mockReset().mockResolvedValue(weekAfter(launch, []))
      const { rerender } = render(named('Revenue', CURRENCY_USD))
      fireEvent.click(await screen.findByRole('button', { name: /^Launch/ }, { timeout: 5000 }))
      await waitFor(() => expect(says()).toEqual(['Revenue', '$51.00']))
      return rerender
    }

    it("is compared by its tile's query, told by its name and in its unit", async () => {
      await openOnRevenue()
      expect(compare.mock.calls.map(([request]) => request)).toEqual([{ id: launch.id, chartQuery: QUERY.spec }])
    })

    it('keeps the name and unit of the answer on screen until the next one lands', async () => {
      const rerender = await openOnRevenue()
      let land: (response: unknown) => void = () => {}
      query.mockImplementation(
        () =>
          new Promise(resolve => {
            land = resolve
          }),
      )
      rerender(named('Signup rate', PERCENT_OF_HUNDRED, signups))
      await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
      expect(says()).toEqual(['Revenue', '$51.00'])

      await act(async () => land(requestsAt('2026-01-01T07:00:00Z')))
      await waitFor(() => expect(says()).toEqual(['Signup rate', '51%']))
    })

    // Without an answer to go by, it is compared by the chart it was written on.
    it("doesn't take the name and unit of an answer that failed", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const rerender = await openOnRevenue()
      query.mockRejectedValue(new ConnectError('down', Code.Unavailable))
      rerender(named('Signup rate', PERCENT_OF_HUNDRED, signups))
      await waitFor(() => expect(says()).toEqual(['purchase', '51']))
    })

    it("takes its tile's new name and unit without a new answer", async () => {
      const rerender = await openOnRevenue()
      rerender(named('Margin', PERCENT_OF_HUNDRED))
      expect(says()).toEqual(['Margin', '51%'])
      expect(query).toHaveBeenCalledTimes(1)
    })
  })
})

// The Overview draws with this component too, and stays live: only a board asks for stored answers.
describe('the events behind a part of the chart', () => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TOP_K,
    topK: {
      dimension: TopKQuery_Dimension.PROPERTY,
      property: '$os',
      metric: AggregationType.TOTAL,
      limit: 10,
      scope: { kind: 'signup' },
    },
  })
  const ranking = (country: string, editing = false) => {
    const filter = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, country)
    return (
      <DashboardInsightContent
        query={create(QueryRequestSchema, { spec: applyDashboardFilters(spec, [filter]) })}
        defaultTimeRange={undefined}
        timeRangeOverride={ROLLING}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="ranking"
        editing={editing}
        compact
      />
    )
  }

  beforeEach(() => {
    const rows = [{ dimensionValue: 'iOS', value: 3 }]
    query.mockReset().mockResolvedValue(create(QueryResponseSchema, { result: { case: 'topK', value: { rows } } }))
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })

  it('are those of the answer on screen, not of the one still loading', async () => {
    const { rerender } = render(ranking('IN'))
    const ios = await screen.findByRole('button', { name: /iOS/ })
    query.mockImplementation(() => new Promise(() => {}))
    rerender(ranking('FR'))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    fireEvent.click(ios)
    expect(eventsAsked(screen.getByRole('menuitem', { name: 'See events' }))).toEqual({
      events: ['signup'],
      filters: [
        ['$country', 'IN'],
        ['$os', 'iOS'],
      ],
      // Its first hour is a whole one.
      range: { from: new Date('2026-01-01T00:00:00Z'), to: ROLLING.to },
    })
  })

  it("are no way out of a board that's being edited", async () => {
    render(ranking('IN', true))
    expect(await screen.findByText('iOS')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  const SEVEN = { from: new Date('2026-01-01T07:00:00Z'), to: new Date('2026-01-01T07:59:59.999Z') }
  // Clicks one of a tile's bars, of as many as have a height, and gives what its link then asks for.
  const clickBar = async (drawn: ReactElement, index: number, count: number) => {
    // Drawn at once, since a bar that is still growing has no middle yet.
    const { container } = render(<StaticChartPreviewProvider>{drawn}</StaticChartPreviewProvider>)
    const bars = () =>
      [...container.querySelectorAll('g.series-bar rect')].filter(
        bar => Number.parseFloat(bar.getAttribute('height') ?? '') > 0,
      )
    await waitFor(() => expect(bars()).toHaveLength(count))
    // The chart hears no click until its effects have run, a moment after its bars are in the page.
    await act(async () => {})
    fireEvent.click(plotOf(container), middleOf(container, bars()[index]))
    return eventsAsked(screen.getByRole('link', { name: 'See events' }))
  }

  it('are those of the one piece of a bar that was clicked', async () => {
    query.mockResolvedValue(requestsAt('2026-01-01T07:00:00Z'))
    expect(await clickBar(tile(DAY), 1, 2)).toEqual({
      events: ['crawler_request'],
      filters: [['$crawler_category', 'search']],
      range: SEVEN,
    })
    expect(screen.getByRole('group', { name: 'Search' })).toBeTruthy()
  })

  // Its bar at seven holds what came before as well, while the link is for the hour that the click names.
  it('are those of the clicked hour alone on a running total', async () => {
    const points = [5, 6, 7].map(hour => ({ time: timestampFromDate(new Date(Date.UTC(2026, 0, 1, hour))), value: 5 }))
    const series = [{ eventKind: 'signup', points }]
    query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
    const events = [{ event: { kind: 'signup' }, aggregation: AggregationType.TOTAL }]
    const total = (
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          viewMode: DashboardTileViewMode.BAR_GROUPED,
          visualization: { runningTotal: true },
        })}
        query={create(QueryRequestSchema, { spec: { insightType: InsightType.TRENDS, events } })}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-running-total"
        compact
      />
    )
    // It has a bar for every hour from five to the end of the day.
    expect(await clickBar(total, 2, 19)).toEqual({ events: ['signup'], filters: [], range: SEVEN })
    expect(peopleAsked(screen.getByRole('link', { name: 'See people' }))).toEqual({ did: [['signup']], range: SEVEN })
  })
})

it('asks for a retention that adds up once it has both events, and what to add up', async () => {
  const nobody = { result: { case: 'retention', value: { overall: {} } } } as const
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, nobody))
  const signUp = { event: { kind: 'signup' } }
  const purchase = { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: '' }
  const asking = (...events: (typeof signUp | typeof purchase)[]) =>
    tile(
      DAY,
      Granularity.HOUR,
      create(QueryRequestSchema, {
        spec: { insightType: InsightType.RETENTION, retentionMeasure: RetentionMeasure.PER_PERSON, events },
      }),
    )

  const { rerender } = render(asking(signUp))
  expect(screen.getByText('Pick both events to start')).toBeTruthy()
  rerender(asking(signUp, purchase))
  expect(screen.getByText('Pick the property to add up')).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 20)))
  expect(query).not.toHaveBeenCalled()

  rerender(asking(signUp, { ...purchase, aggregationProperty: 'amount' }))
  expect(await screen.findByText('Nobody did the first event in this period')).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(1)
})

it('asks for a sum divided by another event once it has that event, and its property to add up', async () => {
  const { at: _, spec, answer: value } = RETURN_BY_CAMPAIGN
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const asking = (retentionSpend: Partial<typeof spec.retentionSpend>) =>
    tile(DAY, Granularity.DAY, create(QueryRequestSchema, { spec: { ...spec, retentionSpend } }))

  const { rerender } = render(asking({}))
  expect(screen.getByText('Pick the event to divide by')).toBeTruthy()
  rerender(asking({ ...spec.retentionSpend, amountProperty: '' }))
  expect(screen.getByText('Pick the property to add up')).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 20)))
  expect(query).not.toHaveBeenCalled()

  rerender(asking(spec.retentionSpend))
  expect(await screen.findByRole('table', { name: 'Sum of amount divided by ad_spend' })).toBeTruthy()
})

// Its editor has a row for that event, and so has Insights, where the tile's menu leads.
it('says where to filter the event that a sum is divided by', async () => {
  const { spec, answer: value } = RETURN_BY_CAMPAIGN
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const filterGroups = [{ filters: [{ property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }] }]
  render(tile(DAY, Granularity.DAY, create(QueryRequestSchema, { spec: { ...spec, filterGroups } })))
  expect(await screen.findByText(/^Filter that event in its own row/)).toBeTruthy()
})

// A board has one granularity for all of its tiles, and the server refuses this one at any but Day.
it("says what to change where a retention's days don't go with its board, and asks for nothing", async () => {
  const { spec, answer: value } = ROLLING_DAYS
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const asking = (granularity: Granularity) => tile(DAY, granularity, create(QueryRequestSchema, { spec }))

  const { rerender } = render(asking(Granularity.WEEK))
  expect(
    screen.getByText(
      "24-hour days need a board by day. Set the board's granularity to Day, or use day ranges in this tile.",
    ),
  ).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 20)))
  expect(query).not.toHaveBeenCalled()

  rerender(asking(Granularity.DAY))
  expect(await screen.findByRole('table', { name: 'Came back' })).toBeTruthy()
})

it('asks for no stored answer outside a board', async () => {
  query.mockReset().mockImplementation(async () => requestsAt('2026-01-01T07:00:00Z'))
  render(tile(DAY))
  await waitFor(() => expect(query).toHaveBeenCalled())
  expect((query.mock.calls[0][0] as QueryRequest).maxAge).toBeUndefined()
})

// Retry after a failed Refresh is still that Refresh, and once one lands the tile takes stored answers again.
it('runs a Refresh until it lands, then takes stored answers again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const maxAgeOf = (request: QueryRequest) => request.maxAge && durationMs(request.maxAge)
  let down = true
  query.mockReset().mockImplementation(async (request: QueryRequest) => {
    if (maxAgeOf(request) === 0 && down) {
      down = false
      throw new ConnectError('down', Code.Unavailable)
    }
    return requestsAt('2026-01-01T07:00:00Z')
  })
  const maxAges = () => query.mock.calls.map(([request]) => maxAgeOf(request))
  const { rerender } = render(tile(DAY, Granularity.HOUR, QUERY, 0))
  await waitFor(() => expect(maxAges()).toEqual([DAY_MS]))
  rerender(tile(DAY, Granularity.HOUR, QUERY, 1))
  fireEvent.click(await screen.findByText('Retry'))
  await waitFor(() => expect(maxAges()).toEqual([DAY_MS, 0, 0]))
  rerender(tile(DAY, Granularity.DAY, QUERY, 1))
  await waitFor(() => expect(maxAges()).toEqual([DAY_MS, 0, 0, DAY_MS]))
})

// Twelve numbers fit above the chart here, and a thirteenth doesn't.
it('leaves its numbers where they are once a newer answer has one more of them', async () => {
  // There are no lines under the chart.
  giveSizes(({ classList }) =>
    classList.contains('empty:hidden') ? { width: 0, height: 0 } : { width: 438, height: 238 },
  )
  const time = timestampFromDate(DAY.from)
  const ofCities = (count: number, madeAt: Date) =>
    create(QueryResponseSchema, {
      computedAt: timestampFromDate(madeAt),
      result: {
        case: 'trends',
        value: {
          series: Array.from({ length: count }, (_, i) => ({
            eventKind: 'page_view',
            breakdown: { city: `City ${i + 1}` },
            points: [{ time, value: 90 - i }],
          })),
        },
      },
    })
  let land = () => {}
  query
    .mockReset()
    .mockResolvedValueOnce(ofCities(12, new Date(Date.now() - DAY_MS)))
    .mockImplementationOnce(() => new Promise(resolve => (land = () => resolve(ofCities(13, new Date())))))
  const place = () => document.querySelector<HTMLElement>('[data-numbers]')?.dataset.numbers
  const byCity = create(QueryRequestSchema, {
    spec: {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view' } }],
      breakdowns: [{ property: 'city' }],
    },
  })
  render(
    <DashboardInsightContent
      query={byCity}
      defaultTimeRange={undefined}
      timeRangeOverride={{ from: new Date(Date.now() - DAY_MS), to: new Date(), label: 'Last 24 hours' }}
      granularityOverride={Granularity.HOUR}
      viewMode={DashboardTileViewMode.LINE}
      queryKeyPrefix="test-numbers"
      compact
      refreshes={0}
    />,
  )
  await waitFor(() => expect(place()).toBe('usual'))
  expect(screen.queryByRole('button', { name: '2 more not shown' })).toBeNull()

  await act(async () => land())
  expect(screen.getByRole('button', { name: '2 more not shown' })).toBeTruthy()
  expect(place()).toBe('usual')
})

describe('a KPI tile', () => {
  const COUNT = create(QueryRequestSchema, {
    spec: {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
    },
  })
  const counted = (value: number) =>
    create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: { series: [{ eventKind: 'page_view', points: [{ time: timestampFromDate(DAY.from), value }] }] },
      },
    })
  const priorDay = (request: QueryRequest) => request.timeRange!.from!.seconds < BigInt(DAY.from.getTime() / 1000)
  const kpi = (refreshes: number, range = DAY, viewMode = DashboardTileViewMode.KPI, held = false) => (
    <DashboardInsightContent
      tile={create(DashboardTileSchema, { id: 'kpi', viewMode, compare: ComparePeriod.PRIOR })}
      query={COUNT}
      defaultTimeRange={undefined}
      timeRangeOverride={range}
      granularityOverride={Granularity.DAY}
      queryKeyPrefix="test-kpi"
      refreshes={refreshes}
      held={held}
    />
  )

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  // A dash is a settled answer with no value.
  it('holds a placeholder, not a dash, from its first render until the figure lands', async () => {
    query.mockReset().mockImplementation(() => new Promise(() => {}))
    render(kpi(0))
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText('–')).toBeNull()
    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(screen.getByText('Loading')).toBeTruthy()
  })

  it('holds the same placeholder while it is held back', async () => {
    query.mockReset().mockImplementation(async (request: QueryRequest) => counted(priorDay(request) ? 50 : 100))
    const { rerender } = render(kpi(0, DAY, DashboardTileViewMode.KPI, true))
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(query).not.toHaveBeenCalled()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText('–')).toBeNull()

    rerender(kpi(0))
    expect(await screen.findByText('100')).toBeTruthy()
  })

  // The number goes with the failed Refresh, so a dash alone would say nothing about why.
  it('says a Refresh failed and runs it again from Retry', async () => {
    let down = true
    query.mockReset().mockImplementation(async (request: QueryRequest) => {
      if (!priorDay(request) && request.maxAge && durationMs(request.maxAge) === 0 && down) {
        down = false
        throw new ConnectError('down', Code.Unavailable)
      }
      return counted(priorDay(request) ? 50 : 100)
    })
    const { rerender } = render(kpi(0))
    expect(await screen.findByText('100')).toBeTruthy()
    rerender(kpi(1))
    fireEvent.click(await screen.findByText('Retry'))
    expect(await screen.findByText('100')).toBeTruthy()
  })

  // An earlier window longer than this one would read as a drop.
  it('compares a total over a window of the same length', async () => {
    query.mockReset().mockResolvedValue(counted(100))
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          id: 'kpi',
          viewMode: DashboardTileViewMode.KPI,
          compare: ComparePeriod.PRIOR,
        })}
        query={COUNT}
        defaultTimeRange={undefined}
        timeRangeOverride={ROLLING}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-kpi-rolling"
      />,
    )
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(startsAsked()).toEqual(['2025-12-30T23:30:00.000Z', '2026-01-01T00:00:00.000Z'])
  })

  it('runs a failed comparison again from its own Retry', async () => {
    let down = true
    query.mockReset().mockImplementation(async (request: QueryRequest) => {
      if (priorDay(request) && down) {
        down = false
        throw new ConnectError('down', Code.Unavailable)
      }
      return counted(priorDay(request) ? 50 : 100)
    })
    render(kpi(0))
    fireEvent.click(await screen.findByText('Retry'))
    expect(await screen.findByText('100.0%')).toBeTruthy()
  })

  // The calendar ends a range with its last day. Compared whole, today so far would read as a fall until midnight.
  describe('over days picked up to today', () => {
    const MONDAY_ON = { from: new Date('2026-01-12T00:00:00Z'), to: new Date('2026-01-15T23:59:59.999Z') }
    const thursday = (time: string) => new Date(`2026-01-15T${time}Z`)
    const weekBefore = (time: string) => ({
      from: new Date('2026-01-05T00:00:00Z'),
      to: new Date(`2026-01-08T${time}Z`),
    })

    const answerFrom = (time: string) =>
      query
        .mockReset()
        .mockImplementation(async () => ({ ...counted(100), computedAt: timestampFromDate(thursday(time)) }))
    const asked = () =>
      query.mock.calls.map(([{ timeRange }]) => ({
        from: timestampDate(timeRange.from),
        to: timestampDate(timeRange.to),
      }))
    const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(thursday('09:17:00'))
      list.mockReset().mockResolvedValue(create(ListResponseSchema))
    })
    afterEach(() => vi.useRealTimers())

    // The answer was stored 37 minutes ago, and is new enough to stay.
    it('compares only as much as its figure counts', async () => {
      answerFrom('08:40:00')
      render(kpi(0, MONDAY_ON))
      await waitFor(() => expect(asked()).toEqual([MONDAY_ON, weekBefore('08:40:00')]))
    })

    it('compares as much as the new figure counts after a Refresh', async () => {
      answerFrom('08:40:00')
      const { rerender } = render(kpi(0, MONDAY_ON))
      await waitFor(() => expect(asked()).toHaveLength(2))

      vi.setSystemTime(thursday('11:40:00'))
      answerFrom('11:40:00')
      rerender(kpi(1, MONDAY_ON))
      await waitFor(() => expect(asked()).toEqual([MONDAY_ON, weekBefore('11:40:00')]))
    })

    // Its figure still counts up to Thursday morning.
    it('asks for nothing more when the day ends on an open page', async () => {
      answerFrom('08:40:00')
      const { rerender } = render(kpi(0, MONDAY_ON))
      await waitFor(() => expect(asked()).toHaveLength(2))

      vi.setSystemTime(new Date('2026-01-16T00:30:00Z'))
      rerender(kpi(0, { ...MONDAY_ON }))
      await settle()
      expect(asked()).toHaveLength(2)
    })

    it('keeps room for the comparison, which waits for the figure', async () => {
      query.mockReset().mockImplementation(() => new Promise(() => {}))
      render(kpi(0, MONDAY_ON))
      await waitFor(() => expect(asked()).toEqual([MONDAY_ON]))
      expect(screen.getByText('vs prior week')).toBeTruthy()
    })

    it("doesn't wait once the days are over", async () => {
      vi.setSystemTime(new Date('2026-01-16T09:17:00Z'))
      query.mockReset().mockImplementation(() => new Promise(() => {}))
      render(kpi(0, MONDAY_ON))
      await waitFor(() => expect(asked()).toEqual([MONDAY_ON, weekBefore('23:59:59.999')]))
    })

    // The server keeps the days before a board's own range ready, and knows them by their length.
    it('leaves the comparison of a range that runs to now as long as the range', async () => {
      const last7 = { from: new Date('2026-01-08T00:00:00Z'), to: thursday('09:17:00') }
      vi.setSystemTime(thursday('09:17:30'))
      answerFrom('08:40:00')
      render(kpi(0, last7))
      await screen.findByText('100')
      await settle()
      expect(asked()).toEqual([last7, { from: new Date('2025-12-31T14:43:00Z'), to: last7.from }])
    })

    it('names the days that were picked, today among them', async () => {
      answerFrom('09:17:00')
      render(kpi(0, { from: new Date('2026-01-13T00:00:00Z'), to: MONDAY_ON.to }))
      await waitFor(() => expect(asked()).toHaveLength(2))
      await settle()
      expect(screen.getByText('vs prior 3d')).toBeTruthy()
    })

    // Its dashed line goes as far as the axis does.
    it('leaves the comparison of a chart whole', async () => {
      answerFrom('08:40:00')
      render(kpi(0, MONDAY_ON, DashboardTileViewMode.LINE))
      await waitFor(() => expect(asked()).toHaveLength(2))
      await settle()
      expect(asked()).toEqual([MONDAY_ON, weekBefore('23:59:59.999')])
    })
  })
})

// Hours from the start of whichever window is asked for, so both windows draw. No counts is no series, as a count
// over a window with nothing in it comes back.
const hoursOf = (request: QueryRequest, counts = [3, 5, 4]) => {
  const from = Number(request.timeRange!.from!.seconds) * 1000
  const points = counts.map((value, hour) => ({
    time: timestampFromDate(new Date(from + hour * 3_600_000)),
    value,
  }))
  const series = counts.length > 0 ? [{ eventKind: 'page_view', points }] : []
  return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
}

describe('a chart given what is usual', () => {
  const HOUR_MS = 3_600_000
  const NEXT_DAY = { from: DAY.to, to: new Date(DAY.to.getTime() + DAY_MS) }
  const views = (...systems: string[]) =>
    create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [
          {
            event: {
              kind: 'page_view',
              filters: systems.map(value => ({ property: '$os', operator: FilterOperator.EQUALS, value })),
            },
            aggregation: AggregationType.TOTAL,
          },
        ],
      },
    })
  const PLAIN = views()
  const FILTERED = views('iOS')
  // Each side builds its own message and range, so the two are told apart by what they hold.
  const usualAt = (request: QueryRequest, range: typeof DAY, ...starts: number[]) => ({
    spec: clone(InsightQuerySpecSchema, request.spec!),
    range: structuredClone(range),
    hours: new Map(starts.map(start => [start, { low: 2, high: 8 }])),
  })
  // For the three hours that hold counts.
  const usualFor = (request: QueryRequest, range = DAY) =>
    usualAt(request, range, ...[0, 1, 2].map(hour => range.from.getTime() + hour * HOUR_MS))

  type ContentProps = Parameters<typeof DashboardInsightContent>[0]
  const chart = (request: QueryRequest, usual: ContentProps['usual'], props: Partial<ContentProps> = {}) => (
    <DashboardInsightContent
      query={request}
      defaultTimeRange={undefined}
      timeRangeOverride={DAY}
      granularityOverride={Granularity.HOUR}
      viewMode={DashboardTileViewMode.AREA}
      queryKeyPrefix="test-usual"
      seriesColor={{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }}
      usual={usual}
      {...props}
    />
  )
  const bands = (container: HTMLElement) => container.querySelectorAll('g.chart-band')

  // Holds back the next answer until it is released.
  const holdBack = () => {
    let release = () => {}
    query.mockImplementation(
      (request: QueryRequest) =>
        new Promise(resolve => {
          release = () => resolve(hoursOf(request))
        }),
    )
    return () => act(async () => release())
  }

  beforeEach(() => {
    query.mockReset().mockImplementation(async (request: QueryRequest) => hoursOf(request))
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })

  it('draws a band only behind the line its own filters drew', async () => {
    const { container, rerender } = render(chart(PLAIN, usualFor(PLAIN)))
    await waitFor(() => expect(bands(container)).toHaveLength(1))

    // The band's answer is in first.
    const release = holdBack()
    rerender(chart(FILTERED, usualFor(FILTERED)))
    expect(bands(container)).toHaveLength(0)
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))

    await release()
    await waitFor(() => expect(bands(container)).toHaveLength(1))
  })

  it('draws one behind a line chart too', async () => {
    const { container } = render(chart(PLAIN, usualFor(PLAIN), { viewMode: DashboardTileViewMode.LINE }))
    await waitFor(() => expect(bands(container)).toHaveLength(1))
  })

  // The chart has to know that bands come, or its line waits out the axis's tween and reaches the band a second late.
  it('lands the axis at once under a new line and its band', async () => {
    const onBandDrawn = vi.fn()
    const still = (request: QueryRequest) => (
      <StaticChartPreviewProvider>{chart(request, usualFor(request), { onBandDrawn })}</StaticChartPreviewProvider>
    )
    const { container, rerender } = render(still(PLAIN))
    await waitFor(() => expect(bands(container)).toHaveLength(1))

    query.mockImplementation(async (request: QueryRequest) => hoursOf(request, [300, 500, 400]))
    rerender(still(FILTERED))
    expect(bands(container)).toHaveLength(0)
    await waitFor(() => expect(bands(container)).toHaveLength(1))
    const rows = () => [...container.querySelectorAll('.chart-grid line')].map(row => row.getAttribute('y1'))
    const landed = rows()
    for (let frame = 0; frame < 20; frame++) await act(() => new Promise(resolve => setTimeout(resolve, 25)))

    expect(landed.length).toBeGreaterThan(1)
    expect(rows()).toEqual(landed)
  })

  it('keeps the band on the line it belongs to while another range loads', async () => {
    const { container, rerender } = render(chart(PLAIN, usualFor(PLAIN)))
    await waitFor(() => expect(bands(container)).toHaveLength(1))

    holdBack()
    rerender(chart(PLAIN, usualFor(PLAIN), { timeRangeOverride: NEXT_DAY }))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(bands(container)).toHaveLength(1)
  })

  // As with Today picked again: the same hours, more of the last one counted.
  describe('for a range that ends later in the same hour', () => {
    const EARLIER = { from: DAY.from, to: new Date(DAY.from.getTime() + 2 * HOUR_MS + 600_000) }
    const LATER = { from: DAY.from, to: new Date(DAY.from.getTime() + 2 * HOUR_MS + 3_000_000) }

    it('takes the old band off the new line', async () => {
      const { container, rerender } = render(chart(PLAIN, usualFor(PLAIN, EARLIER), { timeRangeOverride: EARLIER }))
      await waitFor(() => expect(bands(container)).toHaveLength(1))

      rerender(chart(PLAIN, usualFor(PLAIN, EARLIER), { timeRangeOverride: LATER }))
      await waitFor(() => expect(bands(container)).toHaveLength(0))
      expect(container.querySelector('path[stroke="#4c8dff"]')).not.toBeNull()

      rerender(chart(PLAIN, usualFor(PLAIN, LATER), { timeRangeOverride: LATER }))
      expect(bands(container)).toHaveLength(1)
    })

    it('keeps the new band off the old line', async () => {
      const { container, rerender } = render(chart(PLAIN, usualFor(PLAIN, EARLIER), { timeRangeOverride: EARLIER }))
      await waitFor(() => expect(bands(container)).toHaveLength(1))

      const release = holdBack()
      rerender(chart(PLAIN, usualFor(PLAIN, LATER), { timeRangeOverride: LATER }))
      expect(bands(container)).toHaveLength(0)
      await waitFor(() => expect(query).toHaveBeenCalledTimes(2))

      await release()
      await waitFor(() => expect(bands(container)).toHaveLength(1))
    })
  })

  it.each<[string, ContentProps['usual'], Granularity]>([
    ['nothing usual', undefined, Granularity.HOUR],
    ['what is usual for one hour alone', usualAt(PLAIN, NEXT_DAY, NEXT_DAY.from.getTime()), Granularity.HOUR],
    ['daily buckets', usualFor(PLAIN, NEXT_DAY), Granularity.DAY],
  ])('says when a band is drawn, and when it goes with a range that has no events and %s', async (_, usual, by) => {
    const onBandDrawn = vi.fn()
    const { rerender } = render(chart(PLAIN, usualFor(PLAIN), { onBandDrawn }))
    await waitFor(() => expect(onBandDrawn).toHaveBeenLastCalledWith(true))

    query.mockImplementation(async (request: QueryRequest) => hoursOf(request, []))
    rerender(chart(PLAIN, usual, { timeRangeOverride: NEXT_DAY, granularityOverride: by, onBandDrawn }))
    expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
    await waitFor(() => expect(onBandDrawn).toHaveBeenLastCalledWith(false))
  })

  it.each([
    ['no events', []],
    ['only zeros', [0, 0, 0]],
  ])('keeps the band over a range that has %s, and says so', async (_, counts) => {
    const onBandDrawn = vi.fn()
    query.mockImplementation(async (request: QueryRequest) => hoursOf(request, counts))
    const { container } = render(chart(PLAIN, usualFor(PLAIN), { onBandDrawn }))
    await waitFor(() => expect(onBandDrawn).toHaveBeenLastCalledWith(true))
    expect(bands(container)).toHaveLength(1)
    expect(screen.queryByText('No events recorded in this period')).toBeNull()
  })

  const midnights = [DAY.from.getTime(), DAY.to.getTime()]
  const TWO_DAYS = { from: DAY.from, to: NEXT_DAY.to }
  it.each<[string, ContentProps['usual'], Partial<ContentProps>?]>([
    ['the hours of another day', usualFor(PLAIN, NEXT_DAY)],
    // A day starts with an hour that has a range, but its count is not that hour's.
    [
      'daily buckets',
      usualAt(PLAIN, TWO_DAYS, ...midnights),
      { granularityOverride: Granularity.DAY, timeRangeOverride: TWO_DAYS },
    ],
    ['a chart with no usual at all', undefined],
  ])('draws none for %s', async (_, usual, props) => {
    const onBandDrawn = vi.fn()
    query.mockImplementation(async (request: QueryRequest) => hoursOf(request, [3]))
    const { container } = render(chart(PLAIN, usual, { ...props, onBandDrawn }))
    await waitFor(() => expect(container.querySelector('path[stroke="#4c8dff"]')).not.toBeNull())
    expect(bands(container)).toHaveLength(0)
    expect(onBandDrawn).not.toHaveBeenCalledWith(true)
  })
})

describe('a line tile set to compare', () => {
  const COUNT = create(QueryRequestSchema, {
    spec: {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
    },
  })
  const priorWindow = (request: QueryRequest) => request.timeRange!.from!.seconds < BigInt(DAY.from.getTime() / 1000)
  const splits = (request: QueryRequest, values: Record<string, number[]>) => {
    const from = Number(request.timeRange!.from!.seconds) * 1000
    const series = Object.entries(values).map(([os, counts]) => ({
      eventKind: 'page_view',
      breakdown: { $os: os },
      points: counts.map((value, hour) => ({ time: timestampFromDate(new Date(from + hour * 3_600_000)), value })),
    }))
    return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
  }
  const lineTile = (request: QueryRequest) => (
    <DashboardInsightContent
      tile={create(DashboardTileSchema, {
        id: 'line',
        viewMode: DashboardTileViewMode.LINE,
        compare: ComparePeriod.PRIOR,
      })}
      query={request}
      defaultTimeRange={undefined}
      timeRangeOverride={DAY}
      granularityOverride={Granularity.HOUR}
      queryKeyPrefix="test-line"
    />
  )
  const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 20)))

  beforeEach(() => {
    query.mockReset().mockImplementation(async (request: QueryRequest) => hoursOf(request))
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })

  // The board passes no compareTo: the tile's own setting draws the line, as it shows the KPI's delta.
  it('draws the previous period as a dashed line', async () => {
    const { container } = render(lineTile(COUNT))
    await waitFor(() => expect(container.querySelector('path[stroke-dasharray]')).not.toBeNull())
    expect(screen.getByText('Dashed line is the previous period')).toBeTruthy()
  })

  it('draws the previous period of a formula, and asks for neither window with it', async () => {
    query.mockImplementation(async (request: QueryRequest) => {
      const from = Number(request.timeRange!.from!.seconds) * 1000
      const points = (counts: number[]) =>
        counts.map((value, hour) => ({ time: timestampFromDate(new Date(from + hour * 3_600_000)), value }))
      const series = [
        { eventIndex: 0, eventKind: 'page_view', points: points([10, 20, 40]) },
        { eventIndex: 1, eventKind: 'signup', points: points([1, 4, 4]) },
      ]
      return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
    })
    const rate = create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [
          { event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL, hidden: true },
          { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL, hidden: true },
        ],
        formulas: [{ expression: 'B / A' }],
      },
    })
    const { container } = render(lineTile(rate))
    await waitFor(() => expect(container.querySelector('path[stroke-dasharray]')).not.toBeNull())
    expect(query).toHaveBeenCalledTimes(2)
    for (const [request] of query.mock.calls as [QueryRequest][]) {
      expect(request.spec?.formulas).toEqual([])
      expect(request.spec?.events.map(entry => entry.hidden)).toEqual([false, false])
    }
  })

  // A setting kept through a new breakdown, or from a KPI's days: the Data tab no longer offers it.
  describe('once split', () => {
    const SPLIT = create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
        breakdowns: [{ property: '$os' }],
      },
    })

    it("draws no other split's previous period", async () => {
      query.mockImplementation(async (request: QueryRequest) =>
        priorWindow(request)
          ? splits(request, { Android: [100, 200, 300], iOS: [1, 2, 3] })
          : splits(request, { iOS: [3, 5, 4] }),
      )
      const { container } = render(lineTile(SPLIT))
      await waitFor(() => expect(query).toHaveBeenCalled())
      await settle()
      expect(container.querySelector('path[stroke-dasharray]')).toBeNull()
      expect(screen.queryByText('Dashed line is the previous period')).toBeNull()
      expect(query).toHaveBeenCalledTimes(1)
    })

    it('says nothing of a previous period it could never draw', async () => {
      query.mockImplementation(async (request: QueryRequest) =>
        priorWindow(request) ? splits(request, {}) : splits(request, { Android: [1, 2, 3], iOS: [3, 5, 4] }),
      )
      render(lineTile(SPLIT))
      await waitFor(() => expect(query).toHaveBeenCalled())
      await settle()
      expect(screen.queryByText('No data in the previous period')).toBeNull()
      expect(query).toHaveBeenCalledTimes(1)
    })
  })

  it('draws no part of an all-events total as the previous period', async () => {
    const ALL = create(QueryRequestSchema, {
      spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: '' }, aggregation: AggregationType.TOTAL }] },
    })
    const kinds = (request: QueryRequest, names: string[]) => {
      const time = timestampFromDate(new Date(Number(request.timeRange!.from!.seconds) * 1000))
      const series = names.map(eventKind => ({ eventKind, points: [{ time, value: 4 }] }))
      return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
    }
    query.mockImplementation(async (request: QueryRequest) =>
      priorWindow(request) ? kinds(request, ['signup', 'page_view']) : kinds(request, ['signup']),
    )
    const { container } = render(lineTile(ALL))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    await settle()
    expect(container.querySelector('path[stroke-dasharray]')).toBeNull()
  })

  // An average's grid starts at its first bucket with data, so the two windows can't be laid bucket for bucket.
  it('compares no average', async () => {
    const average = create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.AVG, aggregationProperty: 'duration' }],
      },
    })
    const { container } = render(lineTile(average))
    await waitFor(() => expect(query).toHaveBeenCalled())
    await settle()
    expect(container.querySelector('path[stroke-dasharray]')).toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('asks for neither window until its aggregation has a property', async () => {
    const unfinished = create(QueryRequestSchema, {
      spec: {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.SUM }],
      },
    })
    render(lineTile(unfinished))
    await screen.findByText('Select a property to run this aggregation')
    await settle()
    expect(query).not.toHaveBeenCalled()
  })

  // The server counts from the exact start it's sent, so the first dashed point held half an hour.
  it('asks for the previous period in whole hours', async () => {
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          id: 'line',
          viewMode: DashboardTileViewMode.LINE,
          compare: ComparePeriod.PRIOR,
        })}
        query={COUNT}
        defaultTimeRange={undefined}
        timeRangeOverride={ROLLING}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-line-rolling"
      />,
    )
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(startsAsked()).toEqual(['2025-12-30T23:00:00.000Z', '2026-01-01T00:00:00.000Z'])
  })

  // A line switched to bars keeps the setting, which the Data tab no longer offers.
  it('asks for no previous period once drawn as bars', async () => {
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, {
          id: 'bars',
          viewMode: DashboardTileViewMode.BAR_GROUPED,
          compare: ComparePeriod.PRIOR,
        })}
        query={COUNT}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-bars"
      />,
    )
    await waitFor(() => expect(query).toHaveBeenCalled())
    await settle()
    expect(query).toHaveBeenCalledTimes(1)
  })

  // A collapse to nothing is what the previous period is for, so its failure can't hide behind the empty state.
  it.each([
    ['no series', []],
    ['only zeros', [0, 0, 0]],
  ])('says the previous period failed when this one has %s', async (_, counts) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let down = true
    query.mockImplementation(async (request: QueryRequest) => {
      if (!priorWindow(request)) return hoursOf(request, counts)
      if (down) {
        down = false
        throw new ConnectError('down', Code.Unavailable)
      }
      return hoursOf(request)
    })
    render(lineTile(COUNT))
    expect(await screen.findByText(/Compare unavailable/)).toBeTruthy()
    expect(screen.getByText('No events recorded in this period')).toBeTruthy()
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(screen.queryByText(/Compare unavailable/)).toBeNull())
  })

  it('says when the previous period failed, and runs it again from Retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let down = true
    query.mockImplementation(async (request: QueryRequest) => {
      if (priorWindow(request) && down) {
        down = false
        throw new ConnectError('down', Code.Unavailable)
      }
      return hoursOf(request)
    })
    const { container } = render(lineTile(COUNT))
    expect(await screen.findByText(/Compare unavailable/)).toBeTruthy()
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(container.querySelector('path[stroke-dasharray]')).not.toBeNull())
    expect(screen.queryByText(/Compare unavailable/)).toBeNull()
  })
})

describe('a tile over a query limit', () => {
  const events = (n: number) => Array.from({ length: n }, (_, i) => ({ event: { kind: `event_${i}` } }))
  const crowded = create(QueryRequestSchema, { spec: { insightType: InsightType.TRENDS, events: events(51) } })

  beforeEach(() => {
    query.mockReset().mockResolvedValue(requestsAt('2026-01-01T07:00:00Z'))
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })

  it('asks for nothing, and says why', async () => {
    render(tile(DAY, Granularity.HOUR, crowded))

    expect(await screen.findByText('This tile is over a query limit. A chart can have at most 50 events.')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })

  it('says why as a KPI too', async () => {
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, { id: 'kpi', viewMode: DashboardTileViewMode.KPI })}
        query={crowded}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="test-kpi-limit"
        held
      />,
    )

    // Held back or not: what it says is known already.
    expect(screen.getByText('This tile is over a query limit. A chart can have at most 50 events.')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })

  // Only one made outside the editor can be saved like that. A tile has no room for a link.
  it('says of a funnel split by its last step why there is no chart', async () => {
    const split = { insightType: InsightType.FUNNEL, breakdowns: [{ property: 'plan' }], breakdownStep: 2 }
    render(tile(DAY, Granularity.HOUR, create(QueryRequestSchema, { spec: { ...split, events: events(2) } })))
    expect(await screen.findByText('Nothing comes after the last step to compare.')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it('holds a placeholder instead while that step only stands for one that is looked for', async () => {
    const split = { insightType: InsightType.FUNNEL, breakdowns: [{ property: 'plan' }], breakdownStep: 2 }
    render(
      <DashboardInsightContent
        query={create(QueryRequestSchema, { spec: { ...split, events: events(2) } })}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="test-finds-step"
        findsStep
      />,
    )
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText('Nothing comes after the last step to compare.')).toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it("says when the board's filters took it over", async () => {
    // Groups ORed together, as only a tile made outside the editor has them: each takes the board's filter.
    const saved = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: events(1),
      filterGroupsOperator: LogicalOperator.OR,
      filterGroups: [0, 1].map(group => ({
        operator: LogicalOperator.OR,
        filters: Array.from({ length: 30 }, (_, i) => ({
          property: `p${group}_${i}`,
          operator: FilterOperator.EQUALS,
          value: 'v',
        })),
      })),
    })
    const plan = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
    render(
      <DashboardInsightContent
        tile={create(DashboardTileSchema, { id: 'mcp', content: { case: 'insight', value: { spec: saved } } })}
        query={create(QueryRequestSchema, { spec: applyDashboardFilters(saved, [plan]) })}
        defaultTimeRange={undefined}
        timeRangeOverride={DAY}
        granularityOverride={Granularity.HOUR}
        queryKeyPrefix="test-board-limit"
      />,
    )

    expect(
      await screen.findByText(
        "This board's filters take this tile over a query limit. A chart can have at most 50 filter groups.",
      ),
    ).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })
})

it("shows a refused query in the server's own words", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const refusal = 'the query is larger than 256 KiB; use fewer events, filters or values'
  query.mockReset().mockRejectedValue(new ConnectError(refusal, Code.InvalidArgument))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
  render(tile(DAY))

  expect(await screen.findByText(refusal)).toBeTruthy()
  expect(screen.getByText('Retry')).toBeTruthy()
})

describe('the end of a chart that is still counting', () => {
  const at = (time: string) => new Date(`2026-01-15T${time}Z`)
  // Three hours, the last of which is running at 02:20.
  const LAST_DAY = { from: at('00:00:00'), to: at('02:20:00'), label: 'Last 24 hours' }
  const PICKED = { from: at('00:00:00'), to: at('02:20:00') }

  const board = (range: typeof PICKED, viewMode = DashboardTileViewMode.LINE) => (
    <DashboardInsightContent
      query={create(QueryRequestSchema, { spec: trendsOf('page_view') })}
      defaultTimeRange={undefined}
      timeRangeOverride={range}
      granularityOverride={Granularity.HOUR}
      viewMode={viewMode}
      queryKeyPrefix="test-open"
      compact
    />
  )
  const madeAt = (time: string, counts?: number[]) =>
    query.mockReset().mockImplementation(async (request: QueryRequest) => {
      const answer = hoursOf(request, counts)
      answer.computedAt = timestampFromDate(at(time))
      return answer
    })
  const strip = (container: HTMLElement) => container.querySelector('[data-open-end]')?.textContent

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    list.mockReset().mockResolvedValue(create(ListResponseSchema))
  })
  afterEach(() => vi.useRealTimers())

  it.each<[string, typeof PICKED, string, string, string | undefined]>([
    ['the running hour', LAST_DAY, '02:20:30', '02:20:30', 'Still counting'],
    ['an hour that is over by now, but wasn’t in a stored answer', LAST_DAY, '02:20:30', '03:10:00', 'Incomplete'],
    [
      'nothing of dates that end at the full hour',
      { from: LAST_DAY.from, to: at('02:59:59.999') },
      '04:00:00',
      '04:00:00',
      undefined,
    ],
  ])('marks %s', async (_, range, made, now, says) => {
    vi.setSystemTime(at(now))
    madeAt(made)
    const { container } = render(board(range))
    await waitFor(() => expect(container.querySelectorAll('path').length).toBeGreaterThan(0))
    expect(strip(container)).toBe(says)
  })

  // The answer goes no further than 01:40, so its hour is the last one there, and the one after isn't a zero.
  it('is where a stored answer ends, not where its range does', async () => {
    vi.setSystemTime(at('02:20:30'))
    madeAt('01:40:00', [3, 5])
    const { container } = render(board(LAST_DAY))
    await waitFor(() => expect(strip(container)).toBe('Incomplete'))
    // Halfway between two hours. With a third one it would start at a quarter.
    const shade = container.querySelector('[data-open-end] rect')
    const [x, width] = ['x', 'width'].map(name => Number(shade?.getAttribute(name)))
    expect(x / (x + width)).toBeCloseTo(1 / 2)
  })

  it('is on lines only', async () => {
    vi.setSystemTime(at('02:20:30'))
    madeAt('02:20:30')
    const { container } = render(board(LAST_DAY, DashboardTileViewMode.BAR_STACKED))
    await waitFor(() => expect(barWidths(container).length).toBeGreaterThan(0))
    expect(strip(container)).toBeUndefined()
  })
})
