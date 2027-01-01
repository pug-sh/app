import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { type ComponentProps, Profiler, type ReactNode, useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  InsightType,
  type QueryRequest,
  TrendSeriesSchema,
  UsualRangeResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { i18n } from '@/lib/language'
import { errorFromBody } from '@/test/rpc-errors'
import { sentence } from '@/test/sentence'
import type { CompareTo } from '../dashboards/compare-query'
import { NO_WASH } from '../insights/charts/area-chart'
import refusal from './__fixtures__/session-stats-unknown-type.json'
import { USUAL_EXPLAINED } from './usual-range'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

// The RPC atom builds a real ConnectRPC client at read time. The tile fires two queries (the live
// window and the prior one), and the caption only appears once the second lands.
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

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { buildAiVisitsQuery } = await import('./crawler-queries')
const { hadUsualAtom } = await import('./overview.atoms')
const { buildTrafficStatQuery } = await import('./traffic-queries')
const { TrafficChartTile } = await import('./traffic-chart-tile')

const at = (hour: number) => new Date(Date.UTC(2026, 6, 20, hour))

const trends = (values: number[]) => ({
  result: {
    case: 'trends',
    value: {
      series: [
        create(TrendSeriesSchema, {
          eventKind: 'page_view',
          points: values.map((value, i) => create(DataPointSchema, { time: timestampFromDate(at(i)), value })),
        }),
      ],
    },
  },
})

// What the server answers for a window that holds no events.
const nothing = { result: { case: 'trends', value: { series: [] } } }

// Held, as the page memoizes both: a new one is a new request, whatever compare says.
const QUERY = buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS)
const visitorsFrom = (country: string) =>
  buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS, [
    createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, country),
  ])
const FROM_INDIA = visitorsFrom('IN')
const RANGE = { from: at(0), to: at(3) }

const tile = (compareTo: CompareTo = 'prior', granularity = Granularity.HOUR) => (
  <TrafficChartTile
    tileIndex={0}
    stat={{ id: 'users', kind: 'page_view' }}
    statLabel="Visitors"
    navName="page_view"
    query={QUERY}
    range={RANGE}
    granularity={granularity}
    queryKeyPrefix="test"
    compareTo={compareTo}
  />
)

const starts = () =>
  query.mock.calls.map(([req]) => {
    const from = (req as QueryRequest).timeRange?.from
    return from ? timestampDate(from) : undefined
  })
const asked = (type: InsightType) =>
  query.mock.calls.filter(([req]) => (req as QueryRequest).spec?.insightType === type)
// Requests go out on a timer, so one that shouldn't exist may not have been sent yet.
const timers = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))

const startOf = (req: QueryRequest) => (req.timeRange?.from ? timestampDate(req.timeRange.from).getTime() : undefined)
// The words on screen, and the hidden ones that keep the lines the footer takes with a band.
const footer = () => {
  const words = document.querySelector('p.text-faint')
  return (words?.querySelector('span > span') ?? words)?.textContent
}
const footerHeld = () => document.querySelector('p.text-faint .invisible')?.textContent

// Data in the window on screen (Jul 20) and none in any window before it.
const nothingBefore = async (req: QueryRequest) =>
  (startOf(req) ?? 0) < Date.UTC(2026, 6, 19) ? nothing : trends([4, 9, 6, 7])

// The bug this tile exists to fix: the caption and the "via <event>" footer were two separate faint lines
// stacked on each other. Only one <p> may carry both, and only while the comparison has something to say.
describe('TrafficChartTile footer', () => {
  it('names the dashed line on the tile footer once the prior window lands', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))

    const { container } = render(tile())
    expect(screen.getByText(sentence('via page_view'))).toBeTruthy()

    await waitFor(() =>
      expect(screen.getByText(sentence('via page_view · dashed line is the previous period'))).toBeTruthy(),
    )
    expect(container.querySelectorAll('p.text-faint')).toHaveLength(1)
  })

  it('leaves the footer alone when the prior window has nothing to draw', async () => {
    query.mockResolvedValue(trends([0, 0, 0, 0]))

    render(tile())

    await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(2))
    expect(screen.getByText(sentence('via page_view'))).toBeTruthy()
  })

  it('names the offset on the footer, and queries that window', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('1w'))
    await waitFor(() =>
      expect(screen.getByText(sentence('via page_view · dashed line is 1 week earlier'))).toBeTruthy(),
    )
    expect(starts()).toContainEqual(new Date(Date.UTC(2026, 6, 13)))
  })

  it.each([
    ['1y', Granularity.HOUR, 'no data 1 year ago'],
    ['1y', Granularity.WEEK, 'no data 52 weeks ago'],
    ['1w', Granularity.HOUR, 'no data 1 week ago'],
  ] as const)('says so when the %s window held no data (granularity %i)', async (compareTo, granularity, text) => {
    query.mockImplementation(nothingBefore)
    render(tile(compareTo, granularity))
    await waitFor(() => expect(footer()).toBe(`via page_view · ${text}`))
  })

  it('says so when the previous period held no data', async () => {
    query.mockImplementation(async (req: QueryRequest) => (startOf(req) === at(0).getTime() ? trends([4, 9]) : nothing))
    render(tile())
    await waitFor(() => expect(footer()).toBe('via page_view · no data in the previous period'))
  })

  it('says nothing of an earlier window until it has answered', async () => {
    let release: (value: unknown) => void = () => {}
    const yearBack = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) =>
      startOf(req) === at(0).getTime() ? trends([4, 9, 6, 7]) : yearBack,
    )
    render(tile('1y'))
    await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(2))
    await timers()
    expect(footer()).toBe('via page_view')

    await act(async () => release(nothing))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))
  })

  // The chart says its own window is empty, so there is nothing to compare.
  it('leaves the footer alone when neither window holds data', async () => {
    query.mockResolvedValue(nothing)
    render(tile('1y'))
    await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(2))
    await timers()
    expect(footer()).toBe('via page_view')
  })

  it('draws no dashed line and asks for no earlier window when compare is off', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('off'))
    await waitFor(() => expect(query).toHaveBeenCalled())
    await timers()
    expect(asked(InsightType.TRENDS)).toHaveLength(1)
    expect(screen.getByText(sentence('via page_view'))).toBeTruthy()
  })

  // The chart reports that its dashed line went in an effect, a commit later, and RTL runs effects
  // before rerender returns. So the probe reads the footer in the commit that switched.
  it.each(['off', '1w'] as const)('drops the caption in the same render when compare turns to %s', async next => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    const footers: (string | null | undefined)[] = []
    const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
      useLayoutEffect(() => {
        footers.push(document.querySelector('p.text-faint')?.textContent)
      }, [compareTo])
      return null
    }
    const view = (compareTo: CompareTo) => (
      <>
        {tile(compareTo)}
        <Probe compareTo={compareTo} />
      </>
    )
    const { rerender } = render(view('4w'))
    await waitFor(() =>
      expect(screen.getByText(sentence('via page_view · dashed line is 4 weeks earlier'))).toBeTruthy(),
    )

    rerender(view(next))
    expect(footers.at(-1)).toBe('via page_view')
  })

  // Named off the setting alone, the old answer would call a window that hasn't loaded yet empty.
  it('drops "no data" in the same render when compare turns to another window', async () => {
    query.mockImplementation(nothingBefore)
    const footers: (string | null | undefined)[] = []
    const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
      useLayoutEffect(() => {
        footers.push(footer())
      }, [compareTo])
      return null
    }
    const view = (compareTo: CompareTo) => (
      <>
        {tile(compareTo)}
        <Probe compareTo={compareTo} />
      </>
    )
    const { rerender } = render(view('1y'))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))

    rerender(view('1w'))
    expect(footers.at(-1)).toBe('via page_view')
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 week ago'))
  })

  it.each([
    ['range', { range: { from: at(1), to: at(4) } }],
    ['query', { query: buildTrafficStatQuery('page_view', 'pageviews', InsightType.TRENDS) }],
  ])('drops "no data" in the same render when the %s changes', async (_, change) => {
    query.mockImplementation(nothingBefore)
    const { props } = tile('1y')
    const footers: (string | null | undefined)[] = []
    const Probe = ({ changed }: { changed: boolean }) => {
      useLayoutEffect(() => {
        footers.push(footer())
      }, [changed])
      return null
    }
    const view = (changed: boolean) => (
      <>
        <TrafficChartTile {...props} {...(changed ? change : {})} />
        <Probe changed={changed} />
      </>
    )
    const { rerender } = render(view(false))
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))

    rerender(view(true))
    expect(footers.at(-1)).toBe('via page_view')
    await waitFor(() => expect(footer()).toBe('via page_view · no data 1 year ago'))
  })

  // The hook keeps a window's answer when the window changes, so the old line would sit under the new name.
  it('draws no dashed line under a new window until that window lands', async () => {
    let release: (value: unknown) => void = () => {}
    const fourWeeksBack = new Promise(resolve => {
      release = resolve
    })
    query.mockImplementation(async (req: QueryRequest) =>
      startOf(req) === Date.UTC(2026, 5, 22) ? fourWeeksBack : trends([4, 9, 6, 7]),
    )
    const { rerender } = render(tile('1w'))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 1 week earlier'))

    rerender(tile('4w'))
    expect(footer()).toBe('via page_view')

    await act(async () => release(trends([2, 3, 2, 3])))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 4 weeks earlier'))
  })

  // Points pair up by position, so on monthly buckets either would draw the month before.
  it.each(['1w', '4w'] as const)('draws no dashed line for %s on monthly buckets', async offset => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile(offset, Granularity.MONTH))
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    await timers()
    expect(footer()).toBe('via page_view')
  })

  it('still draws an offset as long as a bucket', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile('1m', Granularity.MONTH))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is 1 month earlier'))
  })

  // Jul 20 2026 is a Monday; a month back is a Saturday and a year back a Sunday.
  it.each([
    ['1m', '4 weeks', Date.UTC(2026, 5, 22)],
    ['1y', '52 weeks', Date.UTC(2025, 6, 21)],
  ] as const)('goes back whole weeks for %s on weekly buckets', async (offset, text, monday) => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    render(tile(offset, Granularity.WEEK))
    await waitFor(() => expect(starts()).toContainEqual(new Date(monday)))
    await waitFor(() => expect(footer()).toBe(`via page_view · dashed line is ${text} earlier`))
  })
})

describe('the hour that isn’t over', () => {
  const NOW = new Date('2026-07-20T23:20:00Z')
  const DAY = { from: at(0), to: NOW, label: 'Last 24 hours' }
  // One of 24 hours is a strip too narrow for the words.
  const day = trends(Array.from({ length: 24 }, (_, hour) => hour + 3))
  const usual = {
    result: {
      case: 'usualRange',
      value: create(UsualRangeResultSchema, {
        total: 22,
        usualTotal: 18,
        points: Array.from({ length: 23 }, (_, hour) => ({ time: timestampFromDate(at(hour)), low: 3, high: 8 })),
      }),
    },
  }
  const serve = (isUsual: boolean) =>
    query.mockImplementation(async (req: QueryRequest) => {
      if (req.spec?.insightType !== InsightType.USUAL_RANGE) return day
      if (isUsual) return usual
      throw new ConnectError('down', Code.Unavailable)
    })
  const overDay = (change: Partial<ComponentProps<typeof TrafficChartTile>> = {}) => (
    <TrafficChartTile {...tile().props} range={DAY} {...change} />
  )

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it.each<[string, boolean, CompareTo, string]>([
    ['alone', false, 'off', 'via page_view · dotted end is still counting'],
    [
      'after the dashed line',
      false,
      'prior',
      'via page_view · dashed line is the previous period, dotted end is still counting',
    ],
    [
      'after the band, too',
      true,
      'prior',
      'via page_view · dashed line is the previous period, shaded band is a usual day, dotted end is still counting',
    ],
  ])('is explained in the footer %s', async (_, isUsual, compareTo, says) => {
    serve(isUsual)
    render(overDay({ compareTo }))
    await waitFor(() => expect(footer()).toBe(says))
  })

  // With four hours in the plot, the last one's strip has room for the words itself.
  it('is explained on the chart where there is room', async () => {
    query.mockResolvedValue(trends([4, 9, 6, 7]))
    vi.setSystemTime(new Date('2026-07-20T03:20:00Z'))
    const range = { from: at(0), to: new Date(), label: 'Today' }
    const { container } = render(overDay({ range, compareTo: 'off' }))
    await waitFor(() => expect(container.querySelector('[data-open-end]')?.textContent).toBe('Still counting'))
    expect(footer()).toBe('via page_view')
  })

  it('has nothing to explain in a day that is over', async () => {
    serve(false)
    vi.setSystemTime(new Date('2026-07-22T10:00:00Z'))
    const range = { from: at(0), to: new Date(at(24).getTime() - 1), label: 'Yesterday' }
    const { container } = render(overDay({ range }))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))
    expect(container.querySelector('[data-open-end]')).toBeNull()
  })
})

describe("the chart's links", () => {
  it('open what it draws, over its dates', async () => {
    query.mockReturnValue(new Promise(() => {}))
    render(tile())
    const button = screen.getByRole('button', { name: 'Tile menu: Visitors' })
    // The pointer anywhere on the tile shows it. A touch screen has none, and paper has no use for a menu.
    expect(button.closest('.group\\/tile')).toBeTruthy()
    expect([...button.classList]).toEqual(
      expect.arrayContaining(['group-hover/tile:opacity-100', 'any-pointer-coarse:opacity-100', 'print:hidden']),
    )

    fireEvent.click(button)
    const items = (await screen.findAllByRole('menuitem')) as HTMLAnchorElement[]
    expect(items.map(({ textContent }) => textContent)).toEqual(['Open in Insights', 'See events', 'See people'])
    for (const { href } of items) expect(readFilterQueryParams(new URL(href).search).timeRange).toEqual(RANGE)
    const { eventFilters, granularity } = readFilterQueryParams(new URL(items[0].href).search)
    expect(eventFilters).toMatchObject([{ kind: 'page_view', aggregation: AggregationType.UNIQUE_USERS }])
    expect(granularity).toBe(Granularity.HOUR)
  })

  it.each([
    ['prior', true],
    ['1m', false],
    ['off', false],
  ] as const)('open it in Insights as an area, beside the period before only for that: %s', async (to, beside) => {
    query.mockReturnValue(new Promise(() => {}))
    render(tile(to))
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu: Visitors' }))
    const { href } = (await screen.findByRole('menuitem', { name: 'Open in Insights' })) as HTMLAnchorElement
    expect(readFilterQueryParams(new URL(href).search)).toMatchObject({ look: { view: 'area' }, comparePrior: beside })
  })

  it('are missing, and their button with them, where no page can ask for what it draws', () => {
    query.mockReturnValue(new Promise(() => {}))
    const { props } = tile()
    render(<TrafficChartTile {...props} query={buildAiVisitsQuery('page_view', InsightType.TRENDS)} />)
    expect(screen.queryByRole('button', { name: /^Tile menu/ })).toBeNull()
  })
})

describe('what is usual', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // A range for each hour in `hours`, as the server gives one only where it can.
  const usual = (total: number, usualTotal?: number, hours = [0, 1, 2]) => ({
    result: {
      case: 'usualRange',
      value: create(UsualRangeResultSchema, {
        total,
        usualTotal,
        points: hours.map(hour => ({ time: timestampFromDate(at(hour)), low: 3, high: 8 })),
      }),
    },
  })
  const serve = (answer: () => unknown, chart: unknown = trends([4, 9, 6, 7])) =>
    query.mockImplementation(async (req: QueryRequest) =>
      req.spec?.insightType === InsightType.USUAL_RANGE ? answer() : chart,
    )

  type TileProps = ComponentProps<typeof TrafficChartTile>
  const view = (change: Partial<TileProps> = {}) => <TrafficChartTile {...tile().props} {...change} />
  const says = () => screen.queryByRole('button', { name: /usually about/ })
  // The same as a reader sees it, since one held blank is on the page too.
  const said = () => (says()?.classList.contains('invisible') ? undefined : says()?.textContent)
  const isEmpty = () => screen.queryByText('No events recorded in this period') !== null
  const bands = () => document.querySelectorAll('g.chart-band').length
  const held = () => document.querySelector('[data-slot="skeleton"].h-3')
  const WITH_BAND = 'via page_view · dashed line is the previous period, shaded band is a usual day'
  const storeOf = (had = false) => {
    const store = createStore()
    if (had) store.set(hadUsualAtom('p1'), { had })
    return { wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider> }
  }
  const washIsDrawn = () =>
    ![...document.querySelectorAll('div')].some(({ classList }) => classList.contains(NO_WASH)) &&
    [...document.querySelectorAll<SVGStopElement>('linearGradient[id^="area-gradient-series0"] stop')].some(
      stop => Number(stop.style.stopOpacity) > 0,
    )

  it('asks once beside the chart, says it, and names the band', async () => {
    serve(() => usual(22, 18))
    render(view())
    await waitFor(() => expect(footer()).toBe(WITH_BAND))
    expect(said()).toBe('22 visitors by 03:00, usually about 18')
    expect(washIsDrawn()).toBe(false)
    expect(asked(InsightType.USUAL_RANGE)).toHaveLength(1)
  })

  // On a busy site it lands well after the line, and the chart would shrink for it under someone reading.
  it('leaves room for it from the start once a visit has had it', async () => {
    const visit = storeOf()
    serve(() => usual(22, 18))
    const first = render(view(), visit)
    expect(held()).toBeNull()
    await waitFor(() => expect(footer()).toBe(WITH_BAND))
    expect(localStorage.getItem('pug:usual:p1')).toBe('{"had":true}')
    first.unmount()

    let land: (answer: unknown) => void = () => {}
    serve(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    render(view(), visit)
    expect(held()).toBeTruthy()
    expect(footerHeld()).toBe(WITH_BAND)
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))
    expect(held()).toBeTruthy()
    expect(footerHeld()).toBe(WITH_BAND)
    expect(washIsDrawn()).toBe(false)

    await act(async () => land(usual(30, 25)))
    expect(said()).toBe('30 visitors by 03:00, usually about 25')
    expect(held()).toBeNull()
    expect(footer()).toBe(WITH_BAND)
  })

  it.each<[string, Partial<TileProps>, boolean]>([
    ['leaves none on the next visit when the project has none any more', {}, false],
    ['still leaves it when only a filter left too few visitors', { query: FROM_INDIA }, true],
  ])('%s', async (_, change, room) => {
    const visit = storeOf(true)
    serve(() => usual(22, undefined, []))
    const first = render(view(change), visit)
    await waitFor(() => expect(held()).toBeNull())
    expect(footerHeld()).toBeUndefined()
    first.unmount()

    render(view(), visit)
    expect(!!held()).toBe(room)
    expect(!!footerHeld()).toBe(room)
  })

  it.each<[string, Partial<TileProps>, boolean]>([
    ['leaves room again once a filter that left too few visitors is taken off', {}, true],
    ['leaves none when another filter takes its place', { query: visitorsFrom('US') }, false],
  ])('%s', async (_, next, room) => {
    serve(() => usual(22, undefined, []))
    const { rerender } = render(view({ query: FROM_INDIA }), storeOf(true))
    await waitFor(() => expect(held()).toBeNull())

    let land: (answer: unknown) => void = () => {}
    serve(
      () =>
        new Promise(resolve => {
          land = resolve
        }),
    )
    rerender(view(next))
    expect(!!held()).toBe(room)
    expect(!!footerHeld()).toBe(room)
    await waitFor(() => expect(asked(InsightType.USUAL_RANGE)).toHaveLength(2))

    await act(async () => land(usual(30, 25)))
    await waitFor(() => expect(said()).toBe('30 visitors by 03:00, usually about 25'))
    expect(held()).toBeNull()
  })

  it.each<[string, Partial<TileProps>]>([
    ['bounce rate', { stat: { id: 'bounceRate', kind: 'page_view' } }],
    ['pages in a session', { stat: { id: 'pagesPerSession', kind: 'page_view' } }],
    ['the length of a visit', { stat: { id: 'avgDuration', kind: 'page_view' } }],
    ['a chart that draws none of the stats', { stat: undefined }],
    ['daily buckets', { granularity: Granularity.DAY }],
    ['a week by the hour', { range: { from: at(0), to: at(7 * 24) } }],
  ])('asks nothing for %s', async (_, change) => {
    serve(() => usual(22, 18))
    render(view(change), storeOf(true))
    expect(held()).toBeNull()
    expect(footerHeld()).toBeUndefined()
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))
    await timers()
    expect(asked(InsightType.USUAL_RANGE)).toHaveLength(0)
  })

  it('names the band alone with compare off', async () => {
    serve(() => usual(22, 18))
    render(view({ compareTo: 'off' }))
    await waitFor(() => expect(footer()).toBe('via page_view · shaded band is a usual day'))
  })

  describe('with nobody yet today', () => {
    const SESSIONS = {
      stat: { id: 'sessions' as const, kind: 'page_view' as const },
      query: buildTrafficStatQuery('page_view', 'sessions', InsightType.TRENDS),
    }

    it.each<[string, Partial<TileProps>, string]>([
      ['visitors', {}, '0 visitors by 03:00, usually about 18'],
      ['sessions', SESSIONS, '0 sessions by 03:00, usually about 18'],
    ])('draws a line at zero under the band, for %s', async (_, change, sentence) => {
      serve(() => usual(0, 18), nothing)
      render(view(change))
      await waitFor(() => expect(said()).toBe(sentence))
      await waitFor(() =>
        expect(footer()).toBe('via page_view · no data in the previous period, shaded band is a usual day'),
      )
      expect([bands(), isEmpty()]).toEqual([1, false])
    })

    it('draws the day before beside it', async () => {
      query.mockImplementation(async (req: QueryRequest) => {
        if (req.spec?.insightType === InsightType.USUAL_RANGE) return usual(0, 18)
        return startOf(req) === at(0).getTime() ? nothing : trends([4, 9, 6, 7])
      })
      render(view())
      await waitFor(() => expect(footer()).toBe(WITH_BAND))
      expect(bands()).toBe(1)
    })

    it('says that nobody came while there is no band, as in the first hours', async () => {
      serve(() => usual(0, 5, [0]), nothing)
      render(view({ range: { from: at(0), to: at(1) } }))
      await waitFor(() => expect(said()).toBe('0 visitors by 01:00, usually about 5'))
      expect([bands(), isEmpty()]).toEqual([0, true])
      expect(footer()).toBe('via page_view')
    })

    // The rows land first, and what they say would be up for a moment before the band's answer turns it into a line.
    it.each<[string, () => unknown, [number, boolean]]>([
      ['draws the line', () => usual(0, 18), [1, false]],
      ['says that nobody came if nothing is usual', () => usual(0, undefined, []), [0, true]],
      ['says it if that fails', () => Promise.reject(new ConnectError('down', Code.Unavailable)), [0, true]],
    ])('waits for the band’s answer, then %s', async (_, answer, then) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      let land = () => {}
      const landed = new Promise<void>(resolve => {
        land = resolve
      })
      serve(async () => {
        await landed
        return answer()
      }, nothing)
      const seen = new Set<boolean>()
      render(
        <Profiler id="tile" onRender={() => seen.add(isEmpty())}>
          {view()}
        </Profiler>,
        storeOf(true),
      )
      await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(2))
      await timers()
      expect([...seen, isEmpty()]).not.toContain(true)
      expect(screen.getByText('Loading')).toBeTruthy()

      await act(async () => land())
      await waitFor(() => expect([bands(), isEmpty()]).toEqual(then))
    })

    // Read at every commit: a chart gone for one frame is back by the time a test looks.
    const ANOTHER = { range: { from: at(1), to: at(4) } }
    const WEEK = { range: { from: at(0), to: at(7 * 24) } }
    const SOME = trends([4, 9, 6, 7])
    it.each<[string, Partial<TileProps>, unknown, unknown, [number, string | undefined]]>([
      ['another day loads', ANOTHER, new Promise(() => {}), SOME, [0, undefined]],
      ['only the band of another day is there', ANOTHER, usual(30, 25), SOME, [1, '30 visitors, usually about 25']],
      ['only the band of another empty day is', ANOTHER, usual(0, 25), nothing, [1, '0 visitors, usually about 25']],
      ['a week loads, which has no band', WEEK, undefined, SOME, [0, undefined]],
    ])('keeps the line and its band while %s', async (_, change, band, line, then) => {
      const seen = new Set<number>()
      const watched = (props: Partial<TileProps>) => (
        <Profiler id="tile" onRender={() => seen.add(bands())}>
          {view(props)}
        </Profiler>
      )
      serve(() => usual(0, 18), nothing)
      const { rerender } = render(watched({}), storeOf(true))
      await waitFor(() => expect([bands(), said()]).toEqual([1, '0 visitors by 03:00, usually about 18']))

      let draw: (answer: unknown) => void = () => {}
      const drawn = new Promise(resolve => {
        draw = resolve
      })
      serve(() => band, drawn)
      seen.clear()
      rerender(watched(change))
      await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(4))
      await timers()
      expect([...seen, isEmpty()]).toEqual([1, false])

      await act(async () => draw(line))
      await waitFor(() => expect([bands(), said()]).toEqual(then))
      expect(isEmpty()).toBe(false)
    })

    it('keeps them when the first day is picked again before the line of the other is there', async () => {
      const onItsWay = new Promise(() => {})
      serve(() => usual(0, 18), nothing)
      const { rerender } = render(view(), storeOf(true))
      await waitFor(() => expect(bands()).toBe(1))

      serve(() => usual(30, 25), onItsWay)
      rerender(view(ANOTHER))
      await waitFor(() => expect(says()?.textContent).toBe('30 visitors, usually about 25'))

      serve(() => onItsWay, onItsWay)
      rerender(view())
      await waitFor(() => expect(asked(InsightType.USUAL_RANGE)).toHaveLength(3))
      expect(bands()).toBe(1)
    })

    it('says at once that nobody came to a project that had no usual day the last time', async () => {
      serve(() => new Promise(() => {}), nothing)
      render(view(), storeOf())
      await waitFor(() => expect(isEmpty()).toBe(true))
    })
  })

  // As Last 24 hours gives a project two weeks old on a Monday.
  it('names the band without a sentence', async () => {
    serve(() => usual(22))
    render(view())
    await waitFor(() => expect(footer()).toContain('shaded band is a usual day'))
    expect(says()).toBeNull()
  })

  it('names no band for one hour, and keeps the fill', async () => {
    serve(() => usual(4, 5, [0]), trends([4, 9]))
    render(view({ range: { from: at(0), to: at(1) } }))
    await waitFor(() => expect(said()).toBe('4 visitors by 01:00, usually about 5'))
    await waitFor(() => expect(washIsDrawn()).toBe(true))
    expect(footer()).toBe('via page_view · dashed line is the previous period')
  })

  it.each<[string, () => unknown]>([
    ['nothing can be said', () => usual(22, undefined, [])],
    [
      'the request fails',
      () => {
        throw new ConnectError('down', Code.Unavailable)
      },
    ],
    ['the answer is of another type', () => trends([1])],
  ])('shows the chart as before when %s', async (_, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    serve(answer)
    render(view(), storeOf(true))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))
    await waitFor(() => expect(asked(InsightType.USUAL_RANGE)).toHaveLength(1))
    await timers()
    expect(says()).toBeNull()
    expect(held()).toBeNull()
    expect(footerHeld()).toBeUndefined()
    expect(footer()).toBe('via page_view · dashed line is the previous period')
    expect(washIsDrawn()).toBe(true)
  })

  // A server that predates the type refuses it every time; one that is down answers later.
  it.each([
    ['an older server once', errorFromBody(refusal), 1],
    ['a server that was down again', new ConnectError('down', Code.Unavailable), 2],
  ])('asks %s', async (_, failure, times) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    serve(() => {
      throw failure
    })
    const store = createStore()
    const { rerender } = render(view(), { wrapper: props => <Provider store={store} {...props} /> })
    await waitFor(() => expect(asked(InsightType.USUAL_RANGE)).toHaveLength(1))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))

    rerender(view({ range: { from: at(1), to: at(4) } }))
    await waitFor(() => expect(asked(InsightType.TRENDS)).toHaveLength(4))
    await timers()
    expect(asked(InsightType.USUAL_RANGE)).toHaveLength(times)
  })

  // The hook keeps its last answer while the next one loads.
  it.each<[string, Partial<TileProps>, string]>([
    ['range', { range: { from: at(1), to: at(4) } }, '30 visitors, usually about 25'],
    ['filters', { query: FROM_INDIA }, '30 visitors by 03:00, usually about 25'],
  ])('drops the sentence in the render that changes the %s, and keeps both lines', async (_, change, next) => {
    serve(() => usual(22, 18))
    const seen: (string | undefined)[] = []
    const Probe = ({ changed }: { changed: boolean }) => {
      useLayoutEffect(() => {
        seen.push(says()?.classList.contains('invisible') ? 'invisible' : says()?.textContent)
      }, [changed])
      return null
    }
    const probed = (changed: boolean) => (
      <>
        {view(changed ? change : {})}
        <Probe changed={changed} />
      </>
    )
    const { rerender } = render(probed(false))
    await waitFor(() => expect(said()).toBe('22 visitors by 03:00, usually about 18'))

    serve(() => usual(30, 25))
    rerender(probed(true))
    expect(seen.at(-1)).toBe('invisible')
    // It holds its own room, so nothing else does.
    expect(held()).toBeNull()
    // The comparison's words are gone already, and the old band's stay with the old line.
    expect(footer()).toBe('via page_view · shaded band is a usual day')
    expect(footerHeld()).toBe(WITH_BAND)
    await waitFor(() => expect(said()).toBe(next))
    expect(footerHeld()).toBe(WITH_BAND)
  })

  // The chart's answer can land last, and until it does the line is the last range's or filter's.
  it.each<[string, Partial<TileProps>, string]>([
    ['range', { range: { from: at(1), to: at(4) } }, '30 visitors, usually about 25'],
    ['filter', { query: FROM_INDIA }, '30 visitors by 03:00, usually about 25'],
  ])('says nothing of a new %s before its line is drawn', async (_, change, next) => {
    // Read at every commit: a sentence up for one frame is gone by the time a test looks.
    const seen = new Set<string | null | undefined>()
    const watched = (props: Partial<TileProps>) => (
      <Profiler id="tile" onRender={() => seen.add(said())}>
        {view(props)}
      </Profiler>
    )
    serve(() => usual(22, 18))
    const { rerender } = render(watched({}))
    await waitFor(() => expect([...seen]).toContain('22 visitors by 03:00, usually about 18'))

    let draw: (answer: unknown) => void = () => {}
    const drawn = new Promise(resolve => {
      draw = resolve
    })
    serve(() => usual(30, 25), drawn)
    rerender(watched(change))
    await waitFor(() => expect(says()?.textContent).toBe(next))
    await timers()
    expect([...seen]).not.toContain(next)

    await act(async () => draw(trends([4, 9, 6, 7])))
    await waitFor(() => expect(said()).toBe(next))
  })

  it('says nothing under a chart that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    query.mockImplementation(async (req: QueryRequest) => {
      if (req.spec?.insightType === InsightType.USUAL_RANGE) return usual(22, 18)
      throw new ConnectError('down', Code.Unavailable)
    })
    render(view())
    await screen.findByRole('button', { name: 'Retry' })
    await waitFor(() => expect(says()).toBeTruthy())
    await timers()
    expect(said()).toBeUndefined()
  })

  // The last hour of the line now holds more than the band allows for.
  it('names no band while only the line has moved on to a later end', async () => {
    serve(() => usual(22, 18))
    const { rerender } = render(view())
    await waitFor(() => expect(footer()).toContain('shaded band is a usual day'))

    serve(() => new Promise(() => {}))
    rerender(view({ range: { from: at(0), to: new Date(at(3).getTime() + 600_000) } }))
    await waitFor(() => expect(footer()).toBe('via page_view · dashed line is the previous period'))
  })

  // A day picked in the calendar ends at 23:59:59.999, so the band is asked for as far as now, and the line isn't.
  it('asks nothing more for the same day picked again, and keeps its band', async () => {
    const day = () => ({ from: at(0), to: new Date(at(24).getTime() - 1) })
    vi.useFakeTimers({ toFake: ['Date'], now: at(2).getTime() + 600_000 })
    serve(() => usual(22, 18))
    const { rerender } = render(view({ range: day() }))
    await waitFor(() => expect(footer()).toContain('shaded band is a usual day'))

    vi.setSystemTime(at(2).getTime() + 3_000_000)
    rerender(view({ range: day() }))
    await timers()
    expect(asked(InsightType.USUAL_RANGE)).toHaveLength(1)
    expect(footer()).toContain('shaded band is a usual day')
  })

  it('explains itself on focus, and to a screen reader', async () => {
    serve(() => usual(22, 18))
    render(view())
    await waitFor(() => expect(says()).toBeTruthy())
    const explained = i18n._(USUAL_EXPLAINED)
    expect(says()?.getAttribute('aria-description')).toBe(explained)
    expect(screen.queryByText(explained)).toBeNull()

    fireEvent.focus(says()!)
    expect(await screen.findByText(explained)).toBeTruthy()
  })
})
