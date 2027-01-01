import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { durationMs, timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { type ComponentProps, Profiler, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema as SavedEventsResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { refreshTimeRange } from '@/lib/date-presets'
import '@/lib/well-known-events'
import { giveSizes } from '@/test/lay-out'
import { showEverything } from '@/test/on-screen'
import { runClock } from '@/test/run-clock'
import { TRACKED, TRACKED_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { trendSeries, usualOn } from '@/test/trend-answers'

const { query, getFilterSchema, list, chart } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  list: vi.fn(),
  chart: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    insightsRPCAtom: atom({ query, getFilterSchema }),
    annotationsRPCAtom: atom({ list }),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// Its picture is drawn on a canvas, which happy-dom has none of.
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => null }))

vi.mock('../insights/content', async importOriginal => {
  const actual = await importOriginal<typeof import('../insights/content')>()
  const InsightsContent = (props: ComponentProps<typeof actual.InsightsContent>) => {
    chart(props)
    return <actual.InsightsContent {...props} />
  }
  return { ...actual, InsightsContent }
})

const { DashboardTileBody } = await import('./tiles')

const HOUR = 3_600_000
const at = (time: string) => new Date(`2026-12-31T${time}Z`)
const OPENED = at('12:00:30')

// When each event first came in, and when it happened where that was earlier.
let cameIn: Record<string, Date>
let happened: Record<string, Date>
// Those that were in before the tile's period.
let earlier: string[]
// Those that a phone with a wrong clock dated years ahead.
let datedAhead: string[]
// When the server made the answers that it keeps for a board.
let storedAt: Date | undefined
const isIn = (kind: string, by: Date) => !!cameIn[kind] && cameIn[kind] <= by
const isBefore = ({ timeRange }: QueryRequest) => timestampDate(timeRange!.to!) < at('00:00:00')
const dateOf = (kind: string) => happened[kind] ?? cameIn[kind]

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const trend = (...kinds: string[]): Spec => ({
  insightType: InsightType.TRENDS,
  events: kinds.map(kind => ({ event: { kind } })),
})
const withUsualRange: Spec = { ...trend('wishlist_added'), includeUsualRange: true }
const placeOfNumbers = () => document.querySelector<HTMLElement>('[data-numbers]')?.dataset.numbers
const board = async ({
  spec = trend('wishlist_added'),
  viewMode = DashboardTileViewMode.LINE,
  compare,
  period = 'Last 7 days',
  ...props
}: { spec?: Spec; viewMode?: DashboardTileViewMode; compare?: ComparePeriod; period?: string } & Partial<
  ComponentProps<typeof DashboardTileBody>
> = {}) => {
  const store = createStore()
  let refreshes = 0
  // Every place that the numbers were drawn in, one after the other.
  const places: string[] = []
  const notePlace = () => {
    const place = placeOfNumbers()
    if (place && place !== places.at(-1)) places.push(place)
  }
  const content = { case: 'insight', value: { spec } } as const
  const tile = create(DashboardTileSchema, { id: 't1', viewMode, compare, content })
  const over = (label: string) => {
    const range = () => refreshTimeRange({ from: OPENED, to: OPENED, label })
    const own = {
      tile,
      globalTimeRange: range(),
      globalGranularity: Granularity.DAY,
      storedAnswers: {
        refreshes,
        report: () => {},
        refreshed: () => ({ range: range(), granularity: Granularity.DAY }),
      },
      ...props,
    }
    return () => (
      <Provider store={store}>
        <Profiler id="tile" onRender={notePlace}>
          <DashboardTileBody {...own} />
        </Profiler>
      </Provider>
    )
  }
  let drawn = over(period)
  const { rerender } = render(drawn())
  await runClock(10)
  const drawAgain = () => rerender(drawn())
  const pick = (label: string) => {
    drawn = over(label)
    drawAgain()
    return runClock(10)
  }
  const refresh = () => {
    refreshes++
    return pick(period)
  }
  return { pick, refresh, drawAgain, places }
}

// Keeps the answer for the period before back, until the function that this gives is called.
const holdComparison = () => {
  const answerNow = query.getMockImplementation()
  let land = () => {}
  query.mockImplementation(request => {
    if (!isBefore(request)) return answerNow?.(request)
    return new Promise(resolve => (land = () => resolve(answerNow?.(request))))
  })
  return () => {
    query.mockImplementation(request => answerNow?.(request))
    land()
    return runClock(10)
  }
}

const figures = () => [...document.querySelectorAll('p.tabular-nums')].map(({ textContent }) => textContent)
const askedAges = () => query.mock.calls.map(([{ maxAge }]) => maxAge && durationMs(maxAge) / HOUR)
const lastEnd = () => timestampDate((query.mock.lastCall?.[0] as QueryRequest).timeRange!.to!)

// The events of a chart that lacks one.
const LACKING: [string, string[]][] = [
  ['alone', ['wishlist_added']],
  ['beside another', ['purchase', 'wishlist_added']],
]
const NONE_YET = sentence('No wishlist_added events yet')
const FILLS = 'This chart fills by itself once they come in'
const NOTHING = 'No events recorded in this period'
const inBerlin = createFilter('city', PropertySource.CUSTOM, FilterOperator.EQUALS, 'Berlin')

beforeEach(() => {
  vi.useFakeTimers({ now: OPENED })
  showEverything()
  clearSchemaCache()
  cameIn = { purchase: at('02:00:00') }
  happened = {}
  earlier = []
  datedAhead = []
  storedAt = undefined
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
  getFilterSchema.mockReset().mockImplementation(async () =>
    create(GetFilterSchemaResponseSchema, {
      events: [
        ...Object.keys(cameIn)
          .filter(kind => isIn(kind, new Date()))
          .map(name => ({ name, count: 5n, lastSeenAt: timestampFromDate(dateOf(name)) })),
        ...datedAhead.map(name => ({
          name,
          count: 1n,
          lastSeenAt: timestampFromDate(new Date('2031-01-01T00:00:00Z')),
        })),
      ],
    }),
  )
  query.mockReset().mockImplementation(async (request: QueryRequest) => {
    const { spec, timeRange, maxAge } = request
    const computedAt = storedAt && maxAge && durationMs(maxAge) > 0 ? storedAt : new Date()
    const [start, end] = [timestampDate(timeRange!.from!), timestampDate(timeRange!.to!)]
    const kinds = (spec?.events ?? []).map(({ event }) => event?.kind ?? '')
    const isWithin = (date: Date) => date >= start && date <= end
    const has = (kind: string) =>
      (isBefore(request) && earlier.includes(kind)) ||
      (isIn(kind, computedAt) && isWithin(dateOf(kind)) && !spec?.filterGroups.length)
    const answer = (result: MessageInitShape<typeof QueryResponseSchema>['result']) =>
      create(QueryResponseSchema, { result, computedAt: timestampFromDate(computedAt) })
    if (spec?.insightType === InsightType.FUNNEL) {
      const steps = kinds.map((eventKind, i) => ({ eventKind, total: i === 0 && has(eventKind) ? 9 : 0 }))
      return answer({ case: 'funnel', value: { series: [{ steps }] } })
    }
    if (spec?.insightType === InsightType.RETENTION) {
      const spent = spec.retentionSpend?.event?.kind ?? ''
      // The chart's filters don't reach it.
      const spend = isIn(spent, computedAt) && isWithin(dateOf(spent)) ? 12.5 : 0
      const cohorts = [{ cohort: '2026-12-30T00:00:00Z', cohortSize: 5, values: spend ? [0, 0] : [], spend }]
      return answer({ case: 'retention', value: { series: [{ cohorts }] } })
    }
    const series = trendSeries(kinds, isBefore(request) ? start : at('00:00:00'), kind => (has(kind) ? 3 : undefined))
    const wasIn = kinds.some(kind => earlier.includes(kind))
    const usualRange = spec?.includeUsualRange ? { points: wasIn ? usualOn(start, end) : [] } : undefined
    return answer({ case: 'trends', value: { series, usualRange } })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("a board's tile", () => {
  it('names the event that has not come in', async () => {
    await board()
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.getByText(FILLS)).toBeTruthy()
  })

  // Its line of zeros would only take room, which a small tile has none of.
  it('names it below the chart of another event too, in place of its line', async () => {
    await board({ spec: trend('purchase', 'wishlist_added') })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(figures()).toEqual(['3'])
  })

  // The chart is drawn again for a prop that is another object than before, and a board has a dozen of them.
  it.each(['purchase', 'wishlist_added'])(
    'leaves its chart alone while only the board is drawn again: %s',
    async kind => {
      const { drawAgain } = await board({ spec: trend(kind) })
      const before = chart.mock.lastCall?.[0]
      drawAgain()
      const after = chart.mock.lastCall?.[0]
      expect(after).not.toBe(before)
      expect(Object.keys(after).filter(name => !Object.is(after[name], before[name]))).toEqual([])
    },
  )

  it('promises nothing for dates that stay where they are', async () => {
    await board({ globalTimeRange: { from: at('00:00:00'), to: at('12:00:00') } })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.queryByText(FILLS)).toBeNull()
  })

  it('never asks for the names while its answers have something of every event', async () => {
    await board({ spec: trend('purchase') })
    await runClock(600)
    expect(getFilterSchema).not.toHaveBeenCalled()
  })

  it.each([
    ['compares its number where all its events are in', ['purchase'], '3'],
    ['shows 0 before its event is in, and compares nothing', ['wishlist_added'], '0'],
    ['shows the sum of the others where one is missing, and compares nothing', ['purchase', 'wishlist_added'], '3'],
  ])('%s', async (_, kinds, sum) => {
    const isMissing = kinds.includes('wishlist_added')
    await board({
      spec: trend(...kinds),
      viewMode: DashboardTileViewMode.KPI,
      compare: ComparePeriod.PRIOR,
    })
    expect(screen.getByText(sum)).toBeTruthy()
    expect(screen.queryAllByText(NONE_YET)).toHaveLength(isMissing ? 1 : 0)
    // The seven days before had no purchase.
    expect(screen.queryAllByText('no prior data')).toHaveLength(isMissing ? 0 : 1)
  })

  // As after a history was brought in, until the server lists its names.
  it.each(LACKING)('compares its number where only the period before has the event: %s', async (_, kinds) => {
    earlier = ['wishlist_added']
    await board({ spec: trend(...kinds), viewMode: DashboardTileViewMode.KPI, compare: ComparePeriod.PRIOR })
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(screen.getByText(/^vs prior/)).toBeTruthy()
  })

  it.each([
    ['draws the line at 0 of one that has a usual range', ['wishlist_added'], 0],
    ['draws no line at 0 for want of a usual range', [], 1],
  ])('%s', async (_, before, said) => {
    earlier = before
    await board({ spec: withUsualRange })
    expect(screen.queryAllByText(NONE_YET)).toHaveLength(said)
    expect(document.querySelectorAll('g.chart-band')).toHaveLength(1 - said)
  })

  it('stops waiting for an event once the period before has it', async () => {
    earlier = ['wishlist_added']
    const landComparison = holdComparison()
    await board({ compare: ComparePeriod.PRIOR })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    await landComparison()
    expect(screen.queryByText(NONE_YET)).toBeNull()

    cameIn.wishlist_added = new Date('2026-12-20T12:00:00Z')
    await runClock(120)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('names one that comes in and is written almost the same', async () => {
    await board({ spec: trend('purchse') })
    expect(screen.getByText(sentence('Did you mean purchase?'))).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'purchase' })).toBeNull()
  })

  it('keeps its usual words anywhere but on a board, and asks for no names', async () => {
    await board({ storedAnswers: undefined })
    expect(screen.getByText(NOTHING)).toBeTruthy()
    expect(getFilterSchema).not.toHaveBeenCalled()
  })
})

describe('an event that comes in after the answer of a tile was made', () => {
  it.each(LACKING)('runs the tile again, once its minute is over: %s', async (_, kinds) => {
    await board({ spec: trend(...kinds) })
    expect(query).toHaveBeenCalledTimes(1)
    cameIn.wishlist_added = at('12:02:10')

    // It is asked for at 12:02:30, and a range that ended then would end at 12:02.
    await runClock(120)
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(query).toHaveBeenCalledTimes(1)
    await runClock(30)
    expect(query).toHaveBeenCalledTimes(2)
    expect(lastEnd()).toEqual(at('12:03:00'))
    expect(askedAges()).toEqual([24, 0])
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(screen.queryByText(NOTHING)).toBeNull()

    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('runs it also where the period before has the event', async () => {
    earlier = ['wishlist_added']
    storedAt = at('11:20:00')
    cameIn.wishlist_added = at('11:40:00')
    await board({ compare: ComparePeriod.PRIOR })
    expect(askedAges()).toEqual([24, 24, 0, 0])
    expect(screen.queryByText(NOTHING)).toBeNull()
  })

  // Its usual range says that it was in before, and nothing of the last hour.
  it('runs it for one that had stopped', async () => {
    earlier = ['wishlist_added']
    storedAt = at('11:20:00')
    cameIn.wishlist_added = at('11:40:00')
    await board({ spec: withUsualRange })
    expect(askedAges()).toEqual([24, 0])
  })

  it('runs it for one that a phone sent late', async () => {
    await board()
    cameIn.wishlist_added = at('12:02:10')
    happened.wishlist_added = at('11:58:00')
    await runClock(180)
    expect(query).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(screen.queryByText(NOTHING)).toBeNull()
  })

  // That it was in before says nothing of what the tile's own answer lacks. The list of names is mostly there last.
  it.each<[string, Parameters<typeof board>[0], boolean]>([
    ['the period before', { compare: ComparePeriod.PRIOR }, false],
    ['the period before, whose answer came last', { compare: ComparePeriod.PRIOR }, true],
    ['its usual range', { spec: withUsualRange }, false],
  ])('runs it for one that a phone sent late, also where it was in before, by %s', async (_, props, comesLast) => {
    earlier = ['wishlist_added']
    const landComparison = comesLast ? holdComparison() : undefined
    await board(props)
    await landComparison?.()
    expect(screen.queryByText(NONE_YET)).toBeNull()
    const asked = query.mock.calls.length
    chart.mockClear()

    cameIn.wishlist_added = at('12:02:10')
    happened.wishlist_added = at('11:58:00')
    await runClock(180)
    expect(askedAges().slice(asked)).toEqual(Array(asked).fill(0))
    expect(figures()[0]).toBe('3')
    expect(chart.mock.calls.filter(([{ unseen }]) => unseen?.length)).toEqual([])

    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2 * asked)
  })

  it('runs it for one that a phone sent late, also where the period is over', async () => {
    await board({ period: 'Yesterday' })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    cameIn.wishlist_added = at('12:02:10')
    happened.wishlist_added = new Date('2026-12-30T15:00:00Z')
    await runClock(180)
    expect(askedAges()).toEqual([24, 0])
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(screen.queryByText(NOTHING)).toBeNull()
  })

  // The answer of a Refresh ends with the last full minute.
  it('runs it for one whose name was still on its way as somebody pressed Refresh', async () => {
    const listNames = getFilterSchema.getMockImplementation()
    let land = () => {}
    getFilterSchema.mockImplementationOnce(() => new Promise(resolve => (land = () => resolve(listNames?.()))))
    const { refresh } = await board()
    cameIn.wishlist_added = at('12:00:45')
    await refresh()
    expect(askedAges()).toEqual([24, 0])
    land()
    await runClock(20)
    expect(askedAges()).toEqual([24, 0, 0])
    expect(screen.queryByText(NOTHING)).toBeNull()
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(3)
  })

  it.each(LACKING)('runs it where the board kept an answer from before: %s', async (_, kinds) => {
    storedAt = at('11:20:00')
    cameIn.wishlist_added = at('11:40:00')
    await board({ spec: trend(...kinds) })
    expect(askedAges()).toEqual([24, 0])
    expect(screen.queryByText(NOTHING)).toBeNull()
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('runs it for another period too, whose answer the board kept as well', async () => {
    storedAt = at('11:20:00')
    cameIn.wishlist_added = at('11:40:00')
    const { pick } = await board()
    await pick('Last 30 days')
    expect(askedAges()).toEqual([24, 0, 24, 0])
    expect(screen.queryByText(NOTHING)).toBeNull()
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(4)
  })

  it.each([
    ['a board without filters', []],
    ['a board with one, which spend is not counted by', [inBerlin]],
  ])('runs it for spend that came in after the kept answer: %s', async (_, globalFilters) => {
    storedAt = at('11:20:00')
    cameIn.ad_spend = at('11:40:00')
    const spec = {
      insightType: InsightType.RETENTION,
      retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
      events: [
        { event: { kind: 'purchase' } },
        { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'total' },
      ],
      retentionSpend: { event: { kind: 'ad_spend' }, amountProperty: 'cost' },
    }
    await board({ spec, globalFilters })
    expect(askedAges()).toEqual([24, 0])
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('runs it once for one that is dated years ahead', async () => {
    await board()
    datedAhead.push('wishlist_added')
    await runClock(900)
    expect(query).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NONE_YET)).toBeNull()
  })

  it('runs it once and no more where a filter leaves nothing of it', async () => {
    await board({ globalFilters: [inBerlin] })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    cameIn.wishlist_added = at('12:02:10')
    await runClock(900)
    expect(query).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NONE_YET)).toBeNull()
  })

  // Each would ask the server anew on every visit to the board.
  it.each<[string, Parameters<typeof board>[0], string[]?]>([
    ['a period that is over', { spec: trend('purchase'), period: 'Yesterday' }],
    ['an event that last came in before the period', { spec: trend('signup'), period: 'Today' }],
    [
      'a later step that nobody got to',
      { spec: { ...trend('page_view', 'purchase'), insightType: InsightType.FUNNEL } },
    ],
    [
      'a filter that leaves nothing of an event that always came in',
      { spec: trend('purchase'), globalFilters: [inBerlin] },
    ],
    [
      'a filter that leaves nothing of one with a usual range',
      { spec: { ...trend('purchase'), includeUsualRange: true }, globalFilters: [inBerlin] },
      ['purchase'],
    ],
    // Nothing in the answer tells them from an event that wasn't in.
    [
      'amounts of 0 beside another event',
      {
        spec: {
          insightType: InsightType.TRENDS,
          events: [
            { event: { kind: 'page_view' } },
            { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'discount' },
          ],
        },
      },
    ],
  ])('leaves the kept answer as it is for %s', async (_, props, before = []) => {
    earlier = before
    storedAt = at('11:20:00')
    cameIn = { page_view: at('02:00:00'), purchase: at('11:40:00'), signup: new Date('2026-12-28T12:00:00Z') }
    await board(props)
    await runClock(600)
    expect(askedAges()).toEqual([24])
  })

  it('is a sum of nothing until then, where the tile adds something up', async () => {
    const spec = {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'wishlist_added' }, aggregation: AggregationType.SUM, aggregationProperty: 'price' }],
    }
    await board({ spec, viewMode: DashboardTileViewMode.KPI })
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.getByText(NONE_YET)).toBeTruthy()
  })
})

// An event that hasn't come in has words under the chart instead of its number. In half of a board those leave four
// numbers no room above the chart, and three of them neither.
describe('a tile whose numbers may have to move for those words', () => {
  const others = ['purchase', 'signed_up', 'cart_viewed']
  // Keeps an answer back, until the function that this gives is called.
  const hold = (rpc: Mock) => {
    const answer = rpc.getMockImplementation()
    let land = (_: boolean) => {}
    rpc.mockImplementation(
      () => new Promise((resolve, reject) => (land = isThere => (isThere ? resolve(answer?.()) : reject('offline')))),
    )
    return async ({ isThere }: { isThere: boolean }) => {
      land(isThere)
      await runClock(1)
    }
  }
  const holdNames = () => hold(getFilterSchema)
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const kind of others) cameIn[kind] = at('02:00:00')
    savedEventsRPC.list.mockReset().mockResolvedValue(create(SavedEventsResponseSchema, { savedEvents: [TRACKED] }))
    giveSizes(element => {
      if (!element.classList.contains('empty:hidden')) return { width: 438, height: 238 }
      const lines = element.children.length
      return { width: lines > 0 ? 438 : 0, height: lines * 20 }
    })
  })

  it('waits for the names, and is then drawn once', async () => {
    const landNames = holdNames()
    const { places } = await board({ spec: trend(...others, 'wishlist_added') })
    expect(query).toHaveBeenCalledTimes(1)
    expect(placeOfNumbers()).toBeUndefined()
    expect(document.querySelector('[data-slot="skeleton"]')).toBeTruthy()

    await landNames({ isThere: true })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(places).toEqual(['beside'])
  })

  // Without both there is room for the other two above the chart, and without one of them there isn't.
  it('waits for the names of two events too, of which one may be in', async () => {
    const landNames = holdNames()
    await board({ spec: trend('purchase', 'signed_up', 'refunded', 'wishlist_added') })
    expect(placeOfNumbers()).toBeUndefined()
    cameIn.refunded = new Date('2026-12-20T12:00:00Z')
    await landNames({ isThere: true })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(placeOfNumbers()).toBe('beside')
  })

  it.each([
    ['the event is in', true],
    ['nobody can tell', false],
  ])('has them all above the chart where %s', async (_, isThere) => {
    const landNames = holdNames()
    await board({ spec: trend(...others, 'wishlist_added') })
    if (isThere) cameIn.wishlist_added = new Date('2026-12-20T12:00:00Z')
    await landNames({ isThere })
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(placeOfNumbers()).toBe('usual')
    expect(figures()).toHaveLength(4)
  })

  it.each([
    ['where they stand beside it either way', [...others, 'refunded', 'wishlist_added'], 'beside'],
    ['where they stand above it either way', ['purchase', 'wishlist_added'], 'usual'],
  ])('is drawn at once %s', async (_, kinds, place) => {
    cameIn.refunded = at('02:00:00')
    const landNames = holdNames()
    await board({ spec: trend(...kinds) })
    expect(placeOfNumbers()).toBe(place)
    await landNames({ isThere: true })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(placeOfNumbers()).toBe(place)
  })

  // Only the project's list of those tells which events a saved one counts.
  it.each([
    ['is then drawn once', true, 'beside'],
    ['has all numbers above the chart where that fails', false, 'usual'],
  ])('waits for the saved events too, and %s', async (_, isThere, place) => {
    const landSaved = hold(savedEventsRPC.list)
    const { places } = await board({ spec: trend(...others, TRACKED_KIND) })
    expect(placeOfNumbers()).toBeUndefined()
    await landSaved({ isThere })
    expect(places).toEqual([place])
    expect(figures()).toHaveLength(isThere ? 0 : 4)
  })

  it('waits for none of them for an event of another kind', async () => {
    hold(savedEventsRPC.list)
    await board({ spec: trend(...others, 'wishlist_added') })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(placeOfNumbers()).toBe('beside')
  })

  it('waits for none of them once the names have failed, since nobody can tell then', async () => {
    hold(savedEventsRPC.list)
    getFilterSchema.mockRejectedValue('offline')
    await board({ spec: trend(...others, TRACKED_KIND) })
    expect(placeOfNumbers()).toBe('usual')
    expect(figures()).toHaveLength(4)
  })

  // A formula still reads the event, and its own number stays.
  it('counts the numbers that go, and not the events', async () => {
    const landNames = holdNames()
    const wishes = { event: { kind: 'wishlist_added' } }
    await board({
      spec: {
        insightType: InsightType.TRENDS,
        events: [...others.slice(0, 2).map(kind => ({ event: { kind } })), wishes],
        formulas: [{ expression: 'C * 2' }, { expression: 'C * 3' }],
      },
    })
    expect(placeOfNumbers()).toBe('beside')
    await landNames({ isThere: true })
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(placeOfNumbers()).toBe('beside')
  })
})
