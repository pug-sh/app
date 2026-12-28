import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { SUMS, TIMES } from '@/test/how-often-answers'
import { inZone } from '@/test/timezone'
import { EIGHT_WEEKS } from '@/test/weekday-hour-answers'

const { query, list } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list }) }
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
const { SharedTileBody } = await import('./shared-tile-body')

const { HOW_OFTEN, WEEKDAY_HOUR } = InsightType
const { TOTAL, SUM, UNIQUE_USERS } = AggregationType
const View = DashboardTileViewMode

const EIGHT_WEEKS_LONG = { from: new Date(Date.UTC(2026, 0, 5)), to: new Date(Date.UTC(2026, 2, 2)) }
const PAST_A_YEAR = { from: new Date(Date.UTC(2025, 0, 1)), to: new Date(Date.UTC(2026, 2, 2)) }

type Measure = { aggregation: AggregationType; aggregationProperty?: string }
const of = (insightType: InsightType, measure: Measure = { aggregation: TOTAL }) =>
  create(InsightQuerySpecSchema, { insightType, events: [{ event: { kind: 'purchase' }, ...measure }] })
const PAID = { aggregation: SUM, aggregationProperty: 'amount' }

const resultOf = (spec: InsightQuerySpec | undefined) =>
  create(QueryResponseSchema, {
    result:
      spec?.insightType === WEEKDAY_HOUR
        ? { case: 'weekdayHour', value: EIGHT_WEEKS }
        : { case: 'howOften', value: spec?.events[0].aggregation === SUM ? SUMS : TIMES },
  })

const tileOf = (spec: InsightQuerySpec, more: MessageInitShape<typeof DashboardTileSchema> = {}) =>
  create(DashboardTileSchema, {
    id: 't1',
    content: { case: 'insight', value: { spec } },
    viewMode: spec.insightType === WEEKDAY_HOUR ? View.WEEKDAY_HOUR : View.HOW_OFTEN,
    ...more,
  })

const show = (
  spec: InsightQuerySpec,
  more: MessageInitShape<typeof DashboardTileSchema> = {},
  range = EIGHT_WEEKS_LONG,
  granularity = Granularity.DAY,
) =>
  render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        tile={tileOf(spec, more)}
        query={create(QueryRequestSchema, { spec })}
        defaultTimeRange={undefined}
        timeRangeOverride={range}
        granularityOverride={granularity}
        queryKeyPrefix="test-tile"
      />
    </Provider>,
  )

const showShared = (
  spec: InsightQuerySpec,
  outcome: MessageInitShape<typeof RenderedTileSchema>['outcome'],
  timeRange = EIGHT_WEEKS_LONG,
) =>
  render(
    <Provider store={createStore()}>
      <SharedTileBody
        renderedTile={create(RenderedTileSchema, { tile: tileOf(spec), outcome })}
        granularity={Granularity.DAY}
        timeZone="UTC"
        timeRange={timeRange}
      />
    </Provider>,
  )

beforeEach(() => {
  query.mockReset().mockImplementation(async ({ spec }: QueryRequest) => resultOf(spec))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
})

afterEach(() => void vi.useRealTimers())

describe('a tile of how often', () => {
  it('has its bars and their figures', async () => {
    show(of(HOW_OFTEN))
    expect(await screen.findByText('times per person')).toBeTruthy()
    expect(screen.getByText('2.8')).toBeTruthy()
    expect(screen.getByText('times in this period')).toBeTruthy()
    expect(query.mock.calls.map(([{ spec }]) => spec.insightType)).toEqual([HOW_OFTEN])
  })

  it("has its sums in the tile's own format", async () => {
    show(of(HOW_OFTEN, PAID), { visualization: { yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD } })
    expect(await screen.findByText('$48.25')).toBeTruthy()
  })

  it('waits for the property of a sum', async () => {
    show(of(HOW_OFTEN, { aggregation: SUM }))
    expect(await screen.findByText('Select a property to run this aggregation')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })
})

describe('a tile of the hours of a week', () => {
  it('has its squares', async () => {
    show(of(WEEKDAY_HOUR, { aggregation: UNIQUE_USERS }))
    expect(await screen.findByRole('grid')).toBeTruthy()
    expect(screen.getAllByRole('gridcell')).toHaveLength(168)
  })

  it('has them on a board that is saved with "1 year"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-02T12:00Z'))
    inZone('UTC', () => {
      const year = resolveDashboardTimeRangePreset(TimeRangePreset.LAST_365_DAYS)
      show(of(WEEKDAY_HOUR), {}, year, Granularity.WEEK)
    })
    expect(await screen.findByRole('grid')).toBeTruthy()
  })

  it('says how long a range it takes, and asks nothing past it', async () => {
    show(of(WEEKDAY_HOUR), {}, PAST_A_YEAR)
    expect(await screen.findByText('Needs a time range of at most 365 days')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })
})

// The server reads the hours of a week over 365 days at most. The Sunday that a year's first week begins on can be too
// early for that, and so can the year's own first day: a board's "1 year" is 365 days and today.
it.each([
  ['a year of how often', HOW_OFTEN, '2025-03-03T00:00Z', '2025-03-02T00:00Z'],
  ['a year of the hours of a week', WEEKDAY_HOUR, '2025-03-03T00:00Z', '2025-03-03T00:00Z'],
  ["a board's own year of them", WEEKDAY_HOUR, '2025-03-02T00:00Z', '2025-03-03T00:00Z'],
  ['one that starts in a browser five hours behind', WEEKDAY_HOUR, '2025-03-02T05:00Z', '2025-03-03T00:00Z'],
  ['one that starts in a browser two hours ahead', WEEKDAY_HOUR, '2025-03-01T22:00Z', '2025-03-02T22:00Z'],
])('starts %s as early as it can on a board by week', async (_, insightType, from, start) => {
  const year = { from: new Date(from), to: new Date('2026-03-02T12:00Z') }
  show(of(insightType), {}, year, Granularity.WEEK)
  await vi.waitFor(() => expect(query).toHaveBeenCalled())
  const [{ timeRange, granularity }] = query.mock.calls[0] as [QueryRequest]
  expect([timestampDate(timeRange!.from!), granularity]).toEqual([new Date(start), Granularity.WEEK])
})

// A tile keeps what was chosen for the line it was before.
it.each([
  ['how often', of(HOW_OFTEN), 'purchase'],
  ['the hours of a week', of(WEEKDAY_HOUR), 'purchase'],
])('compares nothing in a tile of %s, whatever it has stored', async (_, spec, drawn) => {
  show(spec, { compare: ComparePeriod.PRIOR })
  expect(await screen.findByText(drawn)).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(1)
})

describe('on a public link', () => {
  it('are drawn as on the board', () => {
    const { unmount } = showShared(of(HOW_OFTEN), { case: 'result', value: resultOf(of(HOW_OFTEN)) })
    expect(screen.getByText('times per person')).toBeTruthy()
    unmount()
    showShared(of(WEEKDAY_HOUR), { case: 'result', value: resultOf(of(WEEKDAY_HOUR)) })
    expect(screen.getAllByRole('gridcell')).toHaveLength(168)
  })

  it("say how long a range the hours of a week take, in the app's words", () => {
    showShared(of(WEEKDAY_HOUR), { case: 'errorMessage', value: 'refused' }, PAST_A_YEAR)
    expect(screen.getByText('Needs a time range of at most 365 days')).toBeTruthy()
    expect(screen.queryByText('refused')).toBeNull()
  })
})
