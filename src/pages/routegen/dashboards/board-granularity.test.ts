import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { keepsGranularity, tileGranularity } from './board-granularity'

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
type Options = MessageInitShape<typeof VisualizationOptionsSchema>

const View = DashboardTileViewMode
const { TRENDS, FUNNEL, RETENTION } = InsightType
const { TOTAL, SUM, UNIQUE_USERS, PER_USER_AVG, AVG, MIN, MAX } = AggregationType

const KEEPS = 'keeps its weeks'
const DAYS = 'goes by day'

const numbersOf = <T>(members: Record<string, T | string>) =>
  Object.values(members).filter((member): member is T & number => typeof member === 'number' && member > 0)

const tile = (viewMode: DashboardTileViewMode, spec: Spec, visualization?: Options) =>
  create(DashboardTileSchema, { viewMode, visualization, content: { case: 'insight', value: { spec } } })

const rows = (...aggregations: AggregationType[]) =>
  aggregations.map(aggregation => ({ event: { kind: 'purchase' }, aggregation }))

const does = (...of: Parameters<typeof tile>) => (keepsGranularity(tile(...of)) ? KEEPS : DAYS)

describe('a tile of a dashboard by week, on a short range', () => {
  // Each way a chart can be drawn, of people wherever it counts them, and without an option.
  const KINDS: [name: string, does: string, InsightType, DashboardTileViewMode][] = [
    ['a line', DAYS, TRENDS, View.LINE],
    ['an area', DAYS, TRENDS, View.AREA],
    ['grouped bars', DAYS, TRENDS, View.BAR_GROUPED],
    ['stacked bars', DAYS, TRENDS, View.BAR_STACKED],
    ['a table', DAYS, TRENDS, View.TABLE],
    ['a number', KEEPS, TRENDS, View.KPI],
    ['a pie', KEEPS, TRENDS, View.PIE],
    ['a sunburst', DAYS, TRENDS, View.SUNBURST],
    ['one number for the whole range', DAYS, InsightType.SEGMENTATION, View.KPI],
    ['a funnel', DAYS, FUNNEL, View.BAR_GROUPED],
    ['who came back', KEEPS, RETENTION, View.TABLE],
    ['who is new and who is lost', KEEPS, InsightType.NEW_AND_LOST, View.NEW_AND_LOST],
    ['paths', DAYS, InsightType.USER_FLOW, View.SANKEY],
    ['a ranking', DAYS, InsightType.TOP_K, View.TABLE],
    ['a map', DAYS, InsightType.MAP, View.MAP],
    ['how often', DAYS, InsightType.HOW_OFTEN, View.HOW_OFTEN],
    ['the hours of a week', DAYS, InsightType.WEEKDAY_HOUR, View.WEEKDAY_HOUR],
  ]

  it.each(KINDS)('%s %s', (_, expected, insightType, viewMode) => {
    const nestBreakdowns = viewMode === View.SUNBURST
    expect(does(viewMode, { insightType, events: rows(UNIQUE_USERS), nestBreakdowns })).toBe(expected)
  })

  // A new one fails here until it has its row above. No tile can be of the two types that are left.
  it('is of one of these', () => {
    const types = KINDS.map(([, , insightType]) => insightType)
    const views = KINDS.map(([, , , viewMode]) => viewMode)
    expect(numbersOf(InsightType).filter(type => !types.includes(type))).toEqual([
      InsightType.SESSION_STATS,
      InsightType.USUAL_RANGE,
    ])
    expect(numbersOf(View).filter(view => !views.includes(view))).toEqual([])
  })

  // By day, people per week would turn into people per day. Anything else adds up, or the server works it out for the
  // whole range.
  it.each([
    ['a number', View.KPI],
    ['a pie', View.PIE],
  ])('keeps its weeks as %s of what is averaged over them', (_, viewMode) => {
    const ofEvents = (...aggregations: AggregationType[]) =>
      does(viewMode, { insightType: TRENDS, events: rows(...aggregations) })
    expect(numbersOf(AggregationType).filter(aggregation => ofEvents(aggregation) === KEEPS)).toEqual([
      UNIQUE_USERS,
      PER_USER_AVG,
      AVG,
    ])
    expect(ofEvents(TOTAL, UNIQUE_USERS)).toBe(KEEPS)
    expect(does(viewMode, { insightType: TRENDS, session: { metric: SessionMetric.BOUNCE_RATE } })).toBe(DAYS)
  })

  // A formula is averaged over the weeks as soon as it reads one thing that can't be added up.
  it.each<[name: string, DashboardTileViewMode, AggregationType[], string[], string]>([
    ['a ratio of sums', View.KPI, [TOTAL, SUM], ['B / A'], DAYS],
    ['a ratio of a sum to people', View.KPI, [TOTAL, UNIQUE_USERS], ['A / B'], KEEPS],
    ['the span of a property', View.KPI, [MIN, MAX], ['B - A'], KEEPS],
    // A number is its first formula alone, and a pie has all of them.
    ['a number of which only the second reads people', View.KPI, [TOTAL, UNIQUE_USERS], ['A * 2', 'A / B'], DAYS],
    ['a pie of the same two', View.PIE, [TOTAL, UNIQUE_USERS], ['A * 2', 'A / B'], KEEPS],
    ['a pie with people that none of them reads', View.PIE, [TOTAL, UNIQUE_USERS], ['A * 2'], DAYS],
    // What it hides shows again while it can't be drawn.
    ['people, hidden by half a formula', View.KPI, [UNIQUE_USERS], ['A /'], KEEPS],
  ])('with a formula: %s', (_, viewMode, aggregations, expressions, expected) => {
    const events = rows(...aggregations).map(row => ({ ...row, hidden: true }))
    const formulas = expressions.map(expression => ({ expression }))
    expect(does(viewMode, { insightType: TRENDS, events, formulas })).toBe(expected)
  })

  const ofEvents = { insightType: TRENDS, events: rows(TOTAL) }
  const overTime = { insightType: FUNNEL, includePoints: true }
  const goal: Options = { goalLines: [{ value: 500 }] }

  // 500 a week stands far above the bars of its days, and a 4-week average would turn into one of four days.
  it.each<[name: string, DashboardTileViewMode, Spec, Options, string]>([
    ['a line with a goal', View.LINE, ofEvents, goal, KEEPS],
    ['stacked bars with a goal', View.BAR_STACKED, ofEvents, goal, KEEPS],
    ['a funnel over time with a goal', View.LINE, overTime, goal, KEEPS],
    ['a funnel over time without one', View.LINE, overTime, {}, DAYS],
    ['a line of averages', View.LINE, ofEvents, { rollingWindow: 4 }, KEEPS],
    ['a table of averages', View.TABLE, ofEvents, { rollingWindow: 4 }, KEEPS],
    ['a running total', View.LINE, ofEvents, { runningTotal: true }, DAYS],
    // A tile keeps the options of a view or a type that it had before.
    ['a running total that was an average', View.LINE, ofEvents, { runningTotal: true, rollingWindow: 4 }, DAYS],
    ['a table that had a goal', View.TABLE, ofEvents, goal, DAYS],
    ['a number that had both', View.KPI, ofEvents, { ...goal, rollingWindow: 4 }, DAYS],
    [
      'a sunburst that had both',
      View.SUNBURST,
      { ...ofEvents, nestBreakdowns: true },
      { ...goal, rollingWindow: 4 },
      DAYS,
    ],
    ['a funnel that had both', View.LINE, { insightType: FUNNEL }, { ...goal, rollingWindow: 4 }, DAYS],
  ])('with an option: %s', (_, viewMode, spec, options, expected) => {
    expect(does(viewMode, spec, options)).toBe(expected)
  })

  // They have a row for each day, so by week the tile would only ask for a dashboard by day.
  it('goes by day for 24-hour days of who came back', () => {
    const rolling = { insightType: RETENTION, retentionRollingDays: true }
    expect(does(View.TABLE, rolling)).toBe(DAYS)
    expect(does(View.TABLE, { ...rolling, retentionDayRanges: [{ firstDay: 1, lastDay: 7 }] })).toBe(KEEPS)
  })

  it('keeps its weeks where the app is too old to know its kind', () => {
    expect(does(View.LINE, { insightType: 99 as InsightType })).toBe(KEEPS)
  })
})

it('hands each tile its granularity', () => {
  const line = tile(View.LINE, { insightType: TRENDS, events: rows(TOTAL) })
  const people = tile(View.KPI, { insightType: TRENDS, events: rows(UNIQUE_USERS) })
  const of = (granularity: Granularity | undefined, byDay: boolean) =>
    [line, people].map(one => tileGranularity(one, { granularity, byDay }))
  expect(of(Granularity.WEEK, false)).toEqual([Granularity.WEEK, Granularity.WEEK])
  expect(of(Granularity.WEEK, true)).toEqual([Granularity.DAY, Granularity.WEEK])
  expect(of(undefined, false)).toEqual([undefined, undefined])
})
