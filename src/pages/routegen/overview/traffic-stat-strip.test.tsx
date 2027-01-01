import { create } from '@bufbuild/protobuf'
import { type Timestamp, timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { type ReactNode, useLayoutEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  DataPointSchema,
  Granularity,
  InsightType,
  type QueryRequest,
  SessionMetric,
  SessionMetricStatsSchema,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { type ActiveFilter, createFilter } from '@/components/event-filters/filter-model'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { translatePage } from '@/test/page-translator'
import { errorFromBody, refusedOn } from '@/test/rpc-errors'
import type { CompareTo } from '../dashboards/compare-query'
import refusal from './__fixtures__/session-stats-unknown-type.json'
import { SCREEN_NAME_PROPERTY, toggleFilter } from './traffic-filters'
import { buildTrafficStatQuery, type NavKind, type TrafficStatId } from './traffic-queries'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 200, height: 40 }),
}))

const { TrafficStatStrip } = await import('./traffic-stat-strip')

afterEach(() => vi.useRealTimers())

const at = (month: number, d: number, hour = 0, minute = 0, year = 2026) =>
  new Date(Date.UTC(year, month - 1, d, hour, minute))
const day = (d: number) => at(7, d)

const points = (entries: [number, number][]) =>
  entries.map(([d, value]) => create(DataPointSchema, { time: timestampFromDate(day(d)), value }))

const entry = (metric: SessionMetric, total: number, prior: number, pts: [number, number][] = []) =>
  create(SessionMetricStatsSchema, { metric, total, comparisonTotal: prior, points: points(pts) })
const sessionStats = (...metrics: ReturnType<typeof entry>[]) => ({
  result: { case: 'sessionStats', value: { metrics } },
})
const segmentation = (total: number) => ({ result: { case: 'segmentation', value: { total } } })
const trends = () => ({ result: { case: 'trends', value: { series: [create(TrendSeriesSchema)] } } })

// Captured from a server that predates SESSION_STATS.
const olderServerRefusal = () => errorFromBody(refusal)

// SESSION_STATS gets `stats`. Every other question, the event tiles' and any a session tile asks on its own, gets
// `perTile`, with an empty trend.
const serve = ({
  stats,
  perTile = () => segmentation(0),
}: {
  stats: (req: QueryRequest) => unknown
  perTile?: (req: QueryRequest) => unknown
}) =>
  query.mockImplementation(async (req: QueryRequest) => {
    if (req.spec?.insightType === InsightType.SESSION_STATS) return stats(req)
    if (req.spec?.insightType === InsightType.TRENDS) return trends()
    return perTile(req)
  })

const sent = () => query.mock.calls.map(([req]) => req as QueryRequest)
const statsRequests = () => sent().filter(req => req.spec?.insightType === InsightType.SESSION_STATS)
// A session tile asking its own questions, as it did before SESSION_STATS.
const perTileSessionRequests = () =>
  sent().filter(req => req.spec?.session && req.spec.insightType !== InsightType.SESSION_STATS)

const period = (range: { from?: Timestamp; to?: Timestamp } | undefined) => ({
  from: range?.from && timestampDate(range.from),
  to: range?.to && timestampDate(range.to),
})

// The windows before `from` that the tiles with questions of their own asked their totals for.
const earlierTotals = (from: Date) =>
  sent()
    .filter(req => req.spec?.insightType === InsightType.SEGMENTATION)
    .map(req => period(req.timeRange))
    .filter(asked => asked.from && asked.from < from)

// A new store by default, as a page load has one: the fallback to per-tile questions lasts as long as its store.
// `probe` renders after the strip, with the comparison the strip was handed.
const mount = ({
  range = { from: day(1), to: day(4) } as TimeRange,
  granularity = Granularity.DAY,
  filters = [] as ActiveFilter[],
  onSelectStat = (_: TrafficStatId) => {},
  store = createStore(),
  compareTo = 'prior' as CompareTo,
  nav = 'page_view' as NavKind,
  probe = (_: CompareTo): ReactNode => null,
} = {}) => {
  const strip = ({ shown = range, compared = compareTo, narrowed = filters } = {}) => (
    <Provider store={store}>
      <TrafficStatStrip
        nav={{ kind: nav, name: nav }}
        selectedStat="users"
        onSelectStat={onSelectStat}
        range={shown}
        granularity={granularity}
        filters={narrowed}
        compareTo={compared}
      />
      {probe(compared)}
    </Provider>
  )
  const view = render(strip())
  return {
    ...view,
    showRange: (shown: TimeRange) => view.rerender(strip({ shown })),
    showCompare: (compared: CompareTo) => view.rerender(strip({ compared })),
    showFilters: (narrowed: ActiveFilter[]) => view.rerender(strip({ narrowed })),
  }
}

// The label's parent is the tile, whether it drew its figures or failed.
const tile = (label: string) => screen.getByText(label).parentElement as HTMLElement
const sparklineOf = (label: string) => tile(label).querySelector('svg[role="img"]') as SVGSVGElement | null

const SESSION_LABELS = ['Sessions', 'Pages / session', 'Bounce rate', 'Visit duration']

const last12Months = () => {
  const preset = TIME_RANGE_PRESETS.find(candidate => candidate.label === 'Last 12 months')
  if (!preset) throw new Error('no Last 12 months preset')
  return preset.resolve()
}

// happy-dom lays nothing out, so this pins what decides the columns. Going by the window, six tiles shared what the
// sidebar left of it, and at 1024px most of their names were cut.
it("goes six across by the strip's own width, not the window's", async () => {
  serve({ stats: () => sessionStats() })
  mount()
  await waitFor(() => expect(statsRequests()).toHaveLength(1))
  const grid = tile('Visitors').parentElement
  expect(grid?.className.match(/\S*grid-cols-6/g)).toEqual([expect.stringMatching(/^@min-\[\d+rem\]:/)])
  expect(grid?.parentElement?.classList).toContain('@container')
})

// The visits beside it are measured whole, so without its page the number would read as all the pages they saw.
describe('the name of Pageviews', () => {
  const PAGE = '$pathname'
  const SOURCE = '$referrerDomain'

  it.each<[string, NavKind, [property: string, value: string, source?: PropertySource][], string]>([
    ['without a filter', 'page_view', [], 'Pageviews'],
    ['of a page', 'page_view', [[PAGE, '/search']], 'Views of /search'],
    ['of a page without a name', 'page_view', [[PAGE, '']], 'Views of (not set)'],
    [
      'of a page and a source',
      'page_view',
      [
        [SOURCE, 'google.com'],
        [PAGE, '/search'],
      ],
      'Views of /search',
    ],
    [
      'of two pages',
      'page_view',
      [
        [PAGE, '/search'],
        [PAGE, '/cart'],
      ],
      'Views of 2 pages',
    ],
    ['of a source', 'page_view', [[SOURCE, 'google.com']], 'Pageviews'],
    ['of an entry page', 'page_view', [[PAGE, '/search', PropertySource.SESSION_ENTRY]], 'Pageviews'],
    ['of an exit page', 'page_view', [[PAGE, '/search', PropertySource.SESSION_EXIT]], 'Pageviews'],
    ['of a screen', 'screen_view', [[SCREEN_NAME_PROPERTY, 'Search']], 'Views of Search'],
    ['of a screen without a name', 'screen_view', [[SCREEN_NAME_PROPERTY, '']], 'Views of (not set)'],
    [
      'of two screens',
      'screen_view',
      [
        [SCREEN_NAME_PROPERTY, 'Search'],
        [SCREEN_NAME_PROPERTY, 'Cart'],
      ],
      'Views of 2 screens',
    ],
  ])('%s, for a %s', async (_, nav, picked, name) => {
    serve({ stats: () => sessionStats() })
    mount({
      nav,
      filters: picked.reduce<ActiveFilter[]>((filters, one) => toggleFilter(filters, ...one), []),
    })
    await waitFor(() => expect(statsRequests()).toHaveLength(1))

    const names = screen.getAllByRole('button').map(button => button.firstElementChild?.textContent)
    expect(names).toEqual([
      nav === 'page_view' ? 'Visitors' : 'Users',
      'Sessions',
      name,
      nav === 'page_view' ? 'Pages / session' : 'Screens / session',
      'Bounce rate',
      'Visit duration',
    ])
  })

  it('leaves the page to nobody who translates, and says it whole where there is no room', async () => {
    serve({ stats: () => sessionStats() })
    mount({ filters: toggleFilter([], PAGE, '/self-hosting/upgrades') })
    const page = await screen.findByText('/self-hosting/upgrades')
    expect(page.getAttribute('translate')).toBe('no')
    expect(page.title).toBe('/self-hosting/upgrades')
  })

  it('goes with the filters on a page that a browser has translated', async () => {
    serve({ stats: () => sessionStats() })
    const { container, showFilters } = mount()
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    const names = [
      ['/search'],
      ['/search', '/cart'],
      ['/search', '/cart', '/pricing'],
      ['/cart'],
      ['/pricing'],
      [],
    ].map(pages => {
      translatePage(container)
      showFilters(pages.reduce<ActiveFilter[]>((filters, page) => toggleFilter(filters, PAGE, page), []))
      return screen.getAllByRole('button')[2].firstElementChild?.textContent
    })
    expect(names).toEqual([
      'Views of /search',
      'Views of 2 pages',
      'Views of 3 pages',
      'Views of /cart',
      'Views of /pricing',
      'Pageviews',
    ])
  })
})

describe('TrafficStatStrip on a server that knows SESSION_STATS', () => {
  it('draws the four session tiles from one request', async () => {
    serve({
      stats: () =>
        sessionStats(
          entry(SessionMetric.SESSIONS, 12, 10, [
            [1, 5],
            [3, 7],
          ]),
          entry(SessionMetric.AVG_EVENTS_PER_SESSION, 2.5, 2, [
            [1, 2],
            [3, 3],
          ]),
          entry(SessionMetric.BOUNCE_RATE, 40, 50, [
            [1, 30],
            [3, 50],
          ]),
          entry(SessionMetric.AVG_DURATION, 90, 60, [
            [1, 60],
            [3, 120],
          ]),
        ),
    })
    mount()

    for (const [label, value, delta] of [
      ['Sessions', '12', '20.0%'],
      ['Pages / session', '2.5', '25.0%'],
      ['Bounce rate', '40.0%', '20.0%'],
      ['Visit duration', '1m 30s', '50.0%'],
    ]) {
      await waitFor(() => expect(within(tile(label)).getByText(delta)).toBeTruthy())
      expect(within(tile(label)).getByText(value)).toBeTruthy()
      await waitFor(() => expect(sparklineOf(label)).toBeTruthy())
    }
    expect(statsRequests()).toHaveLength(1)
    expect(perTileSessionRequests()).toHaveLength(0)
  })

  it('asks for the aligned window and the period before it', async () => {
    serve({ stats: () => sessionStats() })
    mount({ range: { from: at(7, 1, 12), to: at(7, 4, 12) } })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    const [request] = statsRequests()
    expect(request.granularity).toBe(Granularity.DAY)
    expect(period(request.timeRange)).toEqual({ from: day(1), to: at(7, 4, 12) })
    expect(period(request.comparisonTimeRange)).toEqual({ from: at(6, 27, 12), to: day(1) })
  })

  it('compares today so far with the same hours of yesterday', async () => {
    serve({ stats: () => sessionStats() })
    mount({ range: { from: day(10), to: at(7, 10, 9, 17) }, granularity: Granularity.HOUR })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(period(statsRequests()[0].comparisonTimeRange)).toEqual({ from: day(9), to: at(7, 9, 9, 17) })
  })

  // Compared whole, either would read as a fall until its last hour.
  it.each([
    [
      'a day picked in the calendar',
      at(7, 10, 9, 17),
      { from: day(10), to: new Date(day(11).getTime() - 1) },
      { from: day(9), to: at(7, 9, 9, 17) },
    ],
    [
      'the chart an alert email links, which ends a day after it',
      at(7, 10, 16),
      { from: at(7, 9, 15), to: at(7, 11, 15, 30) },
      { from: at(7, 8, 14), to: at(7, 9, 15) },
    ],
  ])('compares %s only up to now', async (_, now, range, compared) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    serve({ stats: () => sessionStats() })
    mount({ range, granularity: Granularity.HOUR })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(period(statsRequests()[0].timeRange)).toEqual(range)
    expect(period(statsRequests()[0].comparisonTimeRange)).toEqual(compared)
    // Visitors and Pageviews ask for their earlier window themselves.
    await waitFor(() => expect(earlierTotals(range.from)).toEqual([compared, compared]))
  })

  // A figure of a day that isn't over counts up to when it was asked for, and what it is compared with has to end there
  // too. Visitors and Pageviews ask for the two apart, and the session tiles in one request.
  describe('a day opened at 09:17 and still going on at 11:40', () => {
    const today = () => ({ from: day(10), to: new Date(day(11).getTime() - 1) })
    const comparisons = () => statsRequests().map(req => period(req.comparisonTimeRange))

    // What it asked until 09:17 is forgotten.
    const openToday = async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(at(7, 10, 9, 17))
      const view = mount({ range: today(), granularity: Granularity.HOUR })
      await waitFor(() => expect(earlierTotals(day(10))).toHaveLength(2))
      await act(() => new Promise(resolve => setTimeout(resolve, 0)))
      query.mockClear()
      vi.setSystemTime(at(7, 10, 11, 40))
      return view
    }

    it('asks nothing new when it is picked again', async () => {
      serve({ stats: () => sessionStats() })
      const view = await openToday()

      view.showRange(today())
      await act(() => new Promise(resolve => setTimeout(resolve, 0)))

      expect(sent()).toHaveLength(0)
    })

    // Only the one request asks for its own figures again.
    it('ends another comparison where the figure beside it ends', async () => {
      serve({ stats: () => sessionStats() })
      const view = await openToday()

      view.showCompare('1w')

      const early = { from: day(3), to: at(7, 3, 9, 17) }
      await waitFor(() => expect(earlierTotals(day(10))).toEqual([early, early]))
      expect(comparisons()).toEqual([{ from: day(3), to: at(7, 3, 11, 40) }])
    })

    it('compares up to now once a filter asks for every figure again', async () => {
      serve({ stats: () => sessionStats() })
      const view = await openToday()

      view.showFilters([createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')])

      const late = { from: day(9), to: at(7, 9, 11, 40) }
      await waitFor(() => expect(earlierTotals(day(10))).toEqual([late, late]))
      expect(comparisons()).toEqual([late])
    })

    it('compares up to now after a Retry, which asks once', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      let failing = true
      const unlessFailing = (reply: unknown) =>
        failing ? Promise.reject(new ConnectError('HTTP 503', Code.Unavailable)) : reply
      serve({ stats: () => unlessFailing(sessionStats()), perTile: () => unlessFailing(segmentation(3)) })
      await openToday()
      await waitFor(() => expect(screen.getAllByText('Failed to load')).toHaveLength(6))

      failing = false
      for (const label of ['Sessions', 'Visitors']) {
        fireEvent.click(within(tile(label)).getByRole('button', { name: 'Retry' }))
      }

      const late = { from: day(9), to: at(7, 9, 11, 40) }
      await waitFor(() => expect(within(tile('Visitors')).getByText('3')).toBeTruthy())
      expect(earlierTotals(day(10))).toEqual([late])
      expect(comparisons()).toEqual([late])
    })
  })

  // An average over a day with no session has no value, and a count of none is zero.
  it("leaves an average's empty days out of its sparkline, and draws a count's as zero", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(7, 20, 10))
    serve({
      stats: () =>
        sessionStats(
          entry(SessionMetric.SESSIONS, 12, 10, [
            [1, 5],
            [3, 7],
          ]),
          entry(SessionMetric.AVG_DURATION, 56, 50, [
            [1, 52],
            [3, 61],
          ]),
        ),
    })
    mount()

    await waitFor(() => expect(sparklineOf('Sessions')).toBeTruthy())
    fireEvent.pointerMove(sparklineOf('Sessions') as SVGSVGElement, { clientX: 100 })
    expect(within(tile('Sessions')).getByText(/^Jul\s2$/)).toBeTruthy()
    expect(within(tile('Sessions')).getByText('0')).toBeTruthy()

    await waitFor(() => expect(sparklineOf('Visit duration')).toBeTruthy())
    fireEvent.pointerMove(sparklineOf('Visit duration') as SVGSVGElement, { clientX: 100 })
    expect(within(tile('Visit duration')).getByText(/^Jul\s[13]$/)).toBeTruthy()
  })

  it('narrows the request with the filters, as a tile of its own would', async () => {
    const filters = [createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')]
    serve({ stats: () => sessionStats() })
    mount({ filters })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    const own = buildTrafficStatQuery('page_view', 'sessions', InsightType.SEGMENTATION, filters).spec
    expect(statsRequests()[0].spec?.filterGroups).toEqual(own?.filterGroups)
    expect(statsRequests()[0].spec?.filterGroups[0].filters[0].property).toBe('$country')
  })

  // As a tile of its own does: the delta waits for the new range's answer, while the last figure stays up.
  it('holds the deltas back while a new range loads', async () => {
    let land = (_: unknown) => {}
    serve({
      stats: req =>
        period(req.timeRange).from?.getTime() === day(1).getTime()
          ? sessionStats(entry(SessionMetric.SESSIONS, 12, 10))
          : new Promise(resolve => {
              land = resolve
            }),
    })
    const view = mount()
    await waitFor(() => expect(within(tile('Sessions')).getByText('20.0%')).toBeTruthy())

    view.showRange({ from: day(10), to: day(13) })
    await waitFor(() => expect(statsRequests()).toHaveLength(2))
    expect(within(tile('Sessions')).queryByText('20.0%')).toBeNull()
    expect(within(tile('Sessions')).getByText('12')).toBeTruthy()

    await act(async () => land(sessionStats(entry(SessionMetric.SESSIONS, 30, 20))))
    await waitFor(() => expect(within(tile('Sessions')).getByText('50.0%')).toBeTruthy())
    expect(within(tile('Sessions')).getByText('30')).toBeTruthy()
  })

  it('selects the stat a session tile shows', async () => {
    const onSelectStat = vi.fn()
    serve({ stats: () => sessionStats(entry(SessionMetric.BOUNCE_RATE, 40, 50)) })
    mount({ onSelectStat })

    await waitFor(() => expect(within(tile('Bounce rate')).getByText('40.0%')).toBeTruthy())
    fireEvent.click(tile('Bounce rate'))
    expect(onSelectStat).toHaveBeenCalledWith('bounceRate')
  })

  it('asks in one request for Last 12 months by day, whose prior period the server accepts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(7, 20, 10))
    serve({ stats: () => sessionStats() })
    mount({ range: last12Months(), granularity: Granularity.DAY })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(perTileSessionRequests()).toHaveLength(0)
  })

  // Not a limit of ours: the server refuses a prior period starting more than 370 days before the window
  // (comparison_within_a_year). By month this window starts on the 1st and runs 384 days, and so does its prior period.
  it('asks per tile for Last 12 months by month, whose prior period the server would refuse', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(7, 20, 10))
    serve({ stats: () => sessionStats(), perTile: req => segmentation(req.spec?.session ? 12 : 3) })
    mount({ range: last12Months(), granularity: Granularity.MONTH })

    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(statsRequests()).toHaveLength(0)
  })
})

describe('TrafficStatStrip with a comparison picked', () => {
  it('compares the one request with the window the comparison names', async () => {
    serve({ stats: () => sessionStats() })
    mount({ range: { from: at(7, 1, 12), to: at(7, 4, 12) }, compareTo: '1w' })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(period(statsRequests()[0].comparisonTimeRange)).toEqual({ from: at(6, 24), to: at(6, 27, 12) })
  })

  it('asks without a comparison when compare is off, and draws no delta', async () => {
    serve({ stats: req => sessionStats(entry(SessionMetric.SESSIONS, 12, req.comparisonTimeRange ? 10 : 0)) })
    mount({ compareTo: 'off' })

    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(statsRequests()).toHaveLength(1)
    expect(statsRequests()[0].comparisonTimeRange).toBeUndefined()
    expect(within(tile('Sessions')).queryByText(/%$/)).toBeNull()
  })

  it('says so on every session tile when the window picked had no sessions', async () => {
    serve({
      stats: () =>
        sessionStats(
          entry(SessionMetric.SESSIONS, 12, 0),
          entry(SessionMetric.AVG_EVENTS_PER_SESSION, 2.5, 0),
          entry(SessionMetric.BOUNCE_RATE, 40, 0),
          entry(SessionMetric.AVG_DURATION, 90, 0),
        ),
    })
    mount({ compareTo: '1y' })

    for (const label of SESSION_LABELS) {
      await waitFor(() => expect(tile(label).textContent).toContain('no data 1 year ago'))
    }
  })

  // 0 is also what a real 0% bounce rate reads as, and the session count tells the two apart.
  it('does not call a 0% bounce rate no data when the window had sessions', async () => {
    serve({
      stats: () => sessionStats(entry(SessionMetric.SESSIONS, 12, 10), entry(SessionMetric.BOUNCE_RATE, 40, 0)),
    })
    mount({ compareTo: '1y' })

    await waitFor(() => expect(within(tile('Sessions')).getByText('20.0%')).toBeTruthy())
    expect(within(tile('Bounce rate')).getByText('40.0%')).toBeTruthy()
    for (const label of SESSION_LABELS) expect(tile(label).textContent).not.toContain('no data')
  })

  it('stays quiet when the previous period had no sessions', async () => {
    serve({ stats: () => sessionStats(entry(SessionMetric.SESSIONS, 12, 0)) })
    mount()

    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(document.body.textContent).not.toContain('no data')
  })

  // The server refuses a comparison that overlaps the window (comparison_before_window), as a week back does on ten
  // days. The tiles then ask their own questions, against the same week back.
  it('asks per tile when the comparison overlaps the window', async () => {
    serve({ stats: () => sessionStats(), perTile: req => segmentation(req.spec?.session ? 12 : 3) })
    mount({ range: { from: day(1), to: day(11) }, compareTo: '1w' })

    await waitFor(() =>
      expect(perTileSessionRequests().map(req => period(req.timeRange))).toContainEqual({
        from: at(6, 24),
        to: day(4),
      }),
    )
    expect(statsRequests()).toHaveLength(0)
  })

  // With no comparison there is no prior period for the server to refuse.
  it('asks in one request for Last 12 months by month when compare is off', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at(7, 20, 10))
    serve({ stats: () => sessionStats() })
    mount({ range: last12Months(), granularity: Granularity.MONTH, compareTo: 'off' })

    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(perTileSessionRequests()).toHaveLength(0)
  })

  // The hook keeps its last answer when the request changes and marks it loading only in an effect, so the commit
  // that switches still holds the old comparison's figures. The probe reads the tile in that commit, before its
  // effects run.
  it('drops the old delta in the render that switches comparison', async () => {
    // 12 sessions, against 10 a week back and 999 four weeks back.
    const comparedWith = (req: QueryRequest) =>
      period(req.comparisonTimeRange).from?.getTime() === at(6, 24).getTime() ? 10 : 999
    serve({ stats: req => sessionStats(entry(SessionMetric.SESSIONS, 12, comparedWith(req))) })
    const shown: boolean[] = []
    const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
      useLayoutEffect(() => {
        shown.push(tile('Sessions').textContent?.includes('20.0%') ?? false)
      }, [compareTo])
      return null
    }
    const view = mount({ compareTo: '1w', probe: compareTo => <Probe compareTo={compareTo} /> })
    await waitFor(() => expect(within(tile('Sessions')).getByText('20.0%')).toBeTruthy())

    view.showCompare('4w')
    expect(shown.at(-1)).toBe(false)
    await waitFor(() => expect(within(tile('Sessions')).getByText('98.8%')).toBeTruthy())
  })
})

describe('TrafficStatStrip on a server that predates SESSION_STATS', () => {
  it('asks per tile instead, until the page loads again', async () => {
    serve({
      stats: () => Promise.reject(olderServerRefusal()),
      perTile: req => segmentation(req.spec?.session ? 12 : 3),
    })
    const store = createStore()
    const view = mount({ store })

    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(screen.queryByText('Failed to load')).toBeNull()
    expect(statsRequests()).toHaveLength(1)

    view.showRange({ from: day(2), to: day(5) })
    await waitFor(() =>
      expect(perTileSessionRequests().some(req => period(req.timeRange).from?.getTime() === day(2).getTime())).toBe(
        true,
      ),
    )
    expect(statsRequests()).toHaveLength(1)

    // Leaving Overview's traffic view and coming back, in the same page load.
    view.unmount()
    const again = mount({ store })
    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(statsRequests()).toHaveLength(1)

    again.unmount()
    mount()
    await waitFor(() => expect(statsRequests()).toHaveLength(2))
  })
})

// The tiles before SESSION_STATS are the reference: an older server gets the same expectations through them.
describe.each([
  ['knows SESSION_STATS', false],
  ['predates SESSION_STATS', true],
])('an empty period on a server that %s', (_, older) => {
  const serveTotals = (sessions: [number, number], duration: [number, number]) => {
    const totals: Partial<Record<SessionMetric, [number, number]>> = {
      [SessionMetric.SESSIONS]: sessions,
      [SessionMetric.AVG_DURATION]: duration,
    }
    if (!older) {
      serve({
        stats: () =>
          sessionStats(
            ...Object.entries(totals).map(([metric, [current, prior]]) => entry(Number(metric), current, prior)),
          ),
      })
      return
    }
    serve({
      stats: () => Promise.reject(olderServerRefusal()),
      perTile: req => {
        const pair = totals[req.spec?.session?.metric ?? SessionMetric.UNSPECIFIED]
        if (!pair) return segmentation(0)
        return segmentation(period(req.timeRange).from?.getTime() === day(1).getTime() ? pair[0] : pair[1])
      },
    })
  }

  it('reads a window with no sessions as zero, down on the prior period', async () => {
    serveTotals([0, 40], [0, 60])
    mount()

    await waitFor(() => expect(within(tile('Sessions')).getByText('100.0%')).toBeTruthy())
    expect(within(tile('Sessions')).getByText('0')).toBeTruthy()
    await waitFor(() => expect(within(tile('Visit duration')).getByText('100.0%')).toBeTruthy())
    expect(within(tile('Visit duration')).getByText('0s')).toBeTruthy()
  })

  it('draws no change against a prior period with no sessions', async () => {
    serveTotals([40, 0], [60, 0])
    mount()

    await waitFor(() => expect(within(tile('Sessions')).getByText('40')).toBeTruthy())
    await waitFor(() => expect(within(tile('Visit duration')).getByText('1m')).toBeTruthy())
    expect(within(tile('Sessions')).queryByText(/%$/)).toBeNull()
    expect(within(tile('Visit duration')).queryByText(/%$/)).toBeNull()
  })
})

describe('TrafficStatStrip when SESSION_STATS fails', () => {
  it.each([
    ['refuses another part of the request', () => refusedOn(Code.InvalidArgument, 'comparison_time_range')],
    ['is unavailable', () => new ConnectError('HTTP 503', Code.Unavailable)],
  ])('says so on the four tiles when the server %s, and one Retry asks once', async (_, failure) => {
    // useDebouncedQuery logs every failed query.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let failing = true
    serve({
      stats: () => (failing ? Promise.reject(failure()) : sessionStats(entry(SessionMetric.SESSIONS, 12, 10))),
    })
    mount()

    await waitFor(() => expect(screen.getAllByText('Failed to load')).toHaveLength(4))
    for (const label of SESSION_LABELS) expect(within(tile(label)).getByText('Failed to load')).toBeTruthy()
    expect(perTileSessionRequests()).toHaveLength(0)

    failing = false
    fireEvent.click(within(tile('Sessions')).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(within(tile('Sessions')).getByText('12')).toBeTruthy())
    expect(statsRequests()).toHaveLength(2)
  })
})
