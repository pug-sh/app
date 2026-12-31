import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { insightsSearchFromSpec } from '@/lib/insights-link'
import '@/lib/well-known-events'
import { runClock } from '@/test/run-clock'
import { sentence } from '@/test/sentence'
import { trendSeries, usualOn } from '@/test/trend-answers'

const { query, getFilterSchema, chart } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  chart: vi.fn(),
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
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

// Its picture is drawn on a canvas, which happy-dom has none of.
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => null }))

vi.mock('./content', async importOriginal => {
  const actual = await importOriginal<typeof import('./content')>()
  const InsightsContent = (props: ComponentProps<typeof actual.InsightsContent>) => {
    chart(props)
    return <actual.InsightsContent {...props} />
  }
  return { ...actual, InsightsContent }
})

const Insights = (await import('./index.page')).default

const NOW = new Date('2026-12-31T12:00:00Z')
const YESTERDAY = new Date('2026-12-30T00:00:00Z')

// When each event first came in, those that were only in before, and the names that the server lists where that is an
// older copy.
let cameIn: Record<string, Date>
let earlier: string[]
let olderList: string[] | undefined

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const about = (kind: string, more = {}): Spec => ({
  insightType: InsightType.TRENDS,
  events: [{ event: { kind }, ...more }],
})
const search = (spec: Spec, to = NOW, from = YESTERDAY) =>
  insightsSearchFromSpec(create(InsightQuerySpecSchema, spec), { from, to }, Granularity.DAY)

const pass = (seconds = 5) => runClock(seconds)
const open = async (params: string) => {
  window.history.replaceState(null, '', `/insights?${params}`)
  const store = createStore()
  const page = () => (
    <Provider store={store}>
      <Insights />
    </Provider>
  )
  const { rerender } = render(page())
  await pass()
  return { drawAgain: () => rerender(page()) }
}
// Keeps the next answer back, until the function that this gives is called.
const holdNext = () => {
  const answerNow = query.getMockImplementation()
  let land = () => {}
  query.mockImplementationOnce(request => new Promise(resolve => (land = () => resolve(answerNow?.(request)))))
  return () => act(async () => land())
}
const lastAsked = (): QueryRequest => query.mock.lastCall?.[0]
const totals = () => [...document.querySelectorAll('p.tabular-nums')].map(({ textContent }) => textContent)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  clearSchemaCache()
  cameIn = { purchase: YESTERDAY }
  earlier = []
  olderList = undefined
  getFilterSchema.mockReset().mockImplementation(async () =>
    create(GetFilterSchemaResponseSchema, {
      events: (olderList ?? Object.keys(cameIn)).map(name => ({ name, count: 5n })),
    }),
  )
  query.mockReset().mockImplementation(async ({ spec, timeRange }: QueryRequest) => {
    const answer = (result: MessageInitShape<typeof QueryResponseSchema>['result']) =>
      create(QueryResponseSchema, { result })
    if (spec?.insightType === InsightType.USER_FLOW) {
      // Whoever did the event a path starts at counts, also if they never got to the other one.
      const start = spec.userFlow?.after?.kind
      return answer({ case: 'userFlow', value: { total: start && cameIn[start] ? 3n : 0n } })
    }
    if (spec?.insightType === InsightType.RETENTION) {
      const cohorts = [{ cohort: YESTERDAY.toISOString(), cohortSize: 5, values: [0, 0] }]
      return answer({ case: 'retention', value: { series: [{ cohorts }] } })
    }
    const [start, end] = [timestampDate(timeRange!.from!), timestampDate(timeRange!.to!)]
    const isBefore = end <= YESTERDAY
    const kinds = (spec?.events ?? []).map(({ event }) => event?.kind ?? '')
    const has = (kind: string) => cameIn[kind] < end || (isBefore && earlier.includes(kind))
    const series = trendSeries(kinds, isBefore ? start : YESTERDAY, kind => (has(kind) ? 3 : undefined))
    const wasIn = kinds.some(kind => earlier.includes(kind))
    const usualRange = spec?.includeUsualRange ? { points: wasIn ? usualOn(start, end) : [] } : undefined
    return answer({ case: 'trends', value: { series, usualRange } })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a chart of an event that has not come in', () => {
  const NONE_YET = sentence('No wishlist_added events yet')
  const FILLS = 'This chart fills by itself once they come in'

  it('is picked by its name, and draws itself once the event is in', async () => {
    await open('')
    fireEvent.click(screen.getByText('Any event'))
    fireEvent.change(screen.getByPlaceholderText('Search or type a name...'), { target: { value: 'wishlist' } })
    fireEvent.click(screen.getByRole('option', { name: /wishlist_added/ }))
    await pass()
    expect(screen.getByText('none yet')).toBeTruthy()
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.getByText(FILLS)).toBeTruthy()

    const questions = query.mock.calls.length
    await pass(120)
    expect(query).toHaveBeenCalledTimes(questions)

    cameIn.wishlist_added = new Date()
    await pass(65)
    expect(query).toHaveBeenCalledTimes(questions + 1)
    expect(totals()).toEqual(['3'])
    expect(screen.queryByText('none yet')).toBeNull()
    expect(screen.queryByText(NONE_YET)).toBeNull()

    await pass(600)
    expect(query).toHaveBeenCalledTimes(questions + 1)
  })

  it('says so until the next answer is there, and never that nothing was recorded', async () => {
    await open(search(about('wishlist_added'), new Date('2026-12-31T23:59:59Z')))
    const land = holdNext()
    cameIn.wishlist_added = new Date()
    await pass(65)
    expect(query).toHaveBeenCalledTimes(2)
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.getByText('none yet')).toBeTruthy()

    await land()
    expect(totals()).toEqual(['3'])
    expect(screen.queryByText('none yet')).toBeNull()
  })

  // The answer has a line of zeros for it then.
  it('is told of beside another event too, until it is in', async () => {
    const events = ['purchase', 'wishlist_added'].map(kind => ({ event: { kind } }))
    await open(search({ insightType: InsightType.TRENDS, events }, new Date('2026-12-31T23:59:59Z')))
    expect(screen.getAllByText('none yet')).toHaveLength(1)
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(totals()).toEqual(['3'])

    cameIn.wishlist_added = new Date()
    await pass(65)
    expect(query).toHaveBeenCalledTimes(2)
    expect(totals()).toEqual(['3', '3'])
    expect(screen.queryByText('none yet')).toBeNull()
    expect(screen.queryByText(NONE_YET)).toBeNull()

    await pass(600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  // The chart is drawn again for a prop that is another object than before, as with each key typed into the form.
  it.each(['purchase', 'wishlist_added'])(
    'leaves the chart alone while only the page is drawn again: %s',
    async kind => {
      const { drawAgain } = await open(search(about(kind)))
      const before = chart.mock.lastCall?.[0]
      drawAgain()
      const after = chart.mock.lastCall?.[0]
      expect(after).not.toBe(before)
      expect(Object.keys(after).filter(name => !Object.is(after[name], before[name]))).toEqual([])
    },
  )

  // A link's dates stay as they are, and what comes in after them isn't in the chart.
  it('makes no promise for the dates of a link', async () => {
    await open(search(about('wishlist_added')))
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.queryByText(FILLS)).toBeNull()
  })

  it('asks for nothing in a tab that nobody looks at', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await open(search(about('wishlist_added')))
    const questions = getFilterSchema.mock.calls.length
    cameIn.wishlist_added = new Date()
    await pass(3600)
    expect(getFilterSchema).toHaveBeenCalledTimes(questions)
    expect(query).toHaveBeenCalledTimes(1)
    expect(screen.getByText('none yet')).toBeTruthy()
  })

  // As after a reload soon after the first one came in: the server keeps its list of names for a few minutes.
  it('is none where the chart shows it already', async () => {
    cameIn.wishlist_added = YESTERDAY
    olderList = ['purchase']
    await open(search(about('wishlist_added')))
    expect(totals()).toEqual(['3'])
    expect(screen.queryByText('none yet')).toBeNull()
    olderList = undefined
    await pass(300)
    expect(query).toHaveBeenCalledTimes(1)
  })

  // As after a history was brought in, until the server lists its names.
  it('is none where the period before has it', async () => {
    earlier = ['wishlist_added']
    await open(`${search(about('wishlist_added'))}&compare=prior`)
    expect(screen.getByText('Dashed line is the previous period')).toBeTruthy()
    expect(totals()).toEqual(['0'])
    expect(screen.queryByText('none yet')).toBeNull()
    expect(screen.queryByText(NONE_YET)).toBeNull()
  })

  // The server sends no line for a count of 0, and a usual range only to an event that was in before.
  it.each([
    ['is none where it has a usual range, and draws its line at 0', ['wishlist_added'], ['0'], 0],
    ['has no line at 0 for want of a usual range', [], [], 1],
  ])('%s', async (_, before, figures, said) => {
    earlier = before
    const spec = { ...about('wishlist_added'), includeUsualRange: true }
    await open(search(spec, NOW, new Date('2026-12-26T00:00:00Z')))
    expect(totals()).toEqual(figures)
    expect(screen.queryAllByText('none yet')).toHaveLength(said)
    expect(screen.queryAllByText(NONE_YET)).toHaveLength(said)
    expect(screen.queryAllByText('Shaded band is the usual range')).toHaveLength(1 - said)
  })

  // That it was in before says nothing of what the answer on screen lacks.
  it.each([
    ['the period before', about('wishlist_added'), '&compare=prior'],
    ['its usual range', { ...about('wishlist_added'), includeUsualRange: true }, ''],
  ])('is asked for again once the names have it, where %s shows it was in before', async (_, spec, compare) => {
    earlier = ['wishlist_added']
    // Without dates the page has the last 7 days, which end anew with each question. So the period before moves too.
    const params = new URLSearchParams(search(spec))
    params.delete('tf')
    params.delete('tt')
    await open(`${params}${compare}`)
    expect(totals()).toEqual(['0'])
    const asked = query.mock.calls.length
    chart.mockClear()

    const land = holdNext()
    cameIn.wishlist_added = new Date()
    await pass(65)
    expect(query).toHaveBeenCalledTimes(asked + 1)
    expect(screen.queryByText('none yet')).toBeNull()
    await land()
    await pass(600)
    expect(totals()).toEqual(['3'])
    expect(query).toHaveBeenCalledTimes(2 * asked)
    expect(chart.mock.calls.filter(([{ unseen }]) => unseen?.length)).toEqual([])
  })

  it('can add up a number that the event will have', async () => {
    await open(search(about('wishlist_added', { aggregation: AggregationType.SUM, aggregationProperty: 'total' })))
    fireEvent.click(screen.getByText('total').closest('button') as HTMLElement)
    await pass()
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      expect.stringContaining('price'),
    ])
  })
})

describe('a name that is only nearly right', () => {
  const inBerlin = { property: 'city', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'Berlin' }
  const slip = { kind: 'purchse', filters: [inBerlin] }
  const right = { kind: 'purchase', filters: [inBerlin] }

  it.each<[string, Spec, Spec]>([
    ['a row', { events: [{ event: slip }] }, { events: [{ event: right }] }],
    [
      'a user flow',
      { insightType: InsightType.USER_FLOW, userFlow: { scope: slip, maxHops: 3 } },
      { userFlow: { scope: right } },
    ],
    [
      'what a path starts from',
      { insightType: InsightType.USER_FLOW, userFlow: { after: slip, maxHops: 3 } },
      { userFlow: { after: right } },
    ],
    [
      'where a path leads',
      { insightType: InsightType.USER_FLOW, userFlow: { after: { kind: 'purchase' }, before: slip, maxHops: 3 } },
      { userFlow: { after: { kind: 'purchase' }, before: right } },
    ],
    [
      'what a sum is divided by',
      {
        insightType: InsightType.RETENTION,
        retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
        events: [
          { event: { kind: 'purchase' } },
          { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'total' },
        ],
        retentionSpend: { event: slip, amountProperty: 'cost' },
      },
      { retentionSpend: { event: right, amountProperty: 'cost' } },
    ],
  ])('gives way to the right one, and its filters stay: %s', async (_, spec, corrected) => {
    await open(search({ insightType: InsightType.TRENDS, ...spec }))
    fireEvent.click(within(screen.getByText(sentence('Did you mean purchase?'))).getByRole('button'))
    await pass()
    expect(lastAsked().spec).toMatchObject(corrected)
    expect(screen.queryByText(sentence('Did you mean purchase?'))).toBeNull()
    expect(screen.queryByText('none yet')).toBeNull()
  })

  it('is gone with the click, though its chart stays up until the right one is there', async () => {
    cameIn.signup = YESTERDAY
    const events = [{ event: { kind: 'signup' } }, { event: { kind: 'purchse' } }]
    await open(search({ insightType: InsightType.TRENDS, events }))
    expect(totals()).toEqual(['3'])
    query.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.click(within(screen.getByText(sentence('Did you mean purchase?'))).getByRole('button'))
    await pass()
    expect(query).toHaveBeenCalledTimes(2)
    expect(totals()).toEqual(['3'])
    expect(screen.queryByText(sentence('Did you mean purchase?'))).toBeNull()
  })
})
