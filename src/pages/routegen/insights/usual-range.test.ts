import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  type TrendsUsualRange,
  TrendsUsualRangeSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { validator } from '@/network/validator'
import type { ChartPoint } from './charts/types'
import { chartUsual, usualRangeNeeds } from './usual-range'

const visit = { event: { kind: 'page_view' } }
const signup = { event: { kind: 'signup' } }
const eachKind = { event: {} }
const sessions = { session: { metric: SessionMetric.BOUNCE_RATE } }
const rate = { events: [visit, signup].map(row => ({ ...row, hidden: true })), formulas: [{ expression: 'B / A' }] }
const byCountry = { breakdowns: [{ property: '$country' }] }
const oneEvent = 'Needs one event and no breakdown'
const oneFormula = 'Needs one formula, every event hidden and no breakdown'

it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, string | null]>([
  ['one event', { events: [visit] }, null],
  ['every kind of event at once', { events: [{ ...eachKind, combineKinds: true }] }, null],
  ['sessions', sessions, null],
  ['a formula over hidden events', rate, null],
  ['no event yet', {}, oneEvent],
  ['two events', { events: [visit, signup] }, oneEvent],
  ['a line for each kind of event', { events: [eachKind] }, oneEvent],
  ['an event by country', { events: [visit], ...byCountry }, oneEvent],
  ['sessions by country', { ...sessions, ...byCountry }, oneEvent],
  ['a funnel', { insightType: InsightType.FUNNEL, events: [visit] }, oneEvent],
  ['two formulas', { ...rate, formulas: [{ expression: 'A' }, { expression: 'B' }] }, oneFormula],
  ['a formula beside a line', { ...rate, events: [rate.events[0], signup] }, oneFormula],
  ['a formula over each kind of event', { ...rate, events: [{ ...eachKind, hidden: true }] }, oneFormula],
  ['a formula by country', { ...rate, ...byCountry }, oneFormula],
])('says what the usual range of a query needs, by the rule that the server has: %s', (_, spec, needs) => {
  const asked = create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...spec, includeUsualRange: true })
  expect(usualRangeNeeds(asked)).toBe(needs)
  // The client has that rule too, and holds back a query that breaks it.
  const { violations = [] } = validator.validate(InsightQuerySpecSchema, asked)
  const isRefused = violations.some(({ ruleId }) => ruleId === 'insight_query_spec.usual_range_one_line')
  expect(isRefused).toBe(needs !== null)
})

describe('what a chart says of its usual range', () => {
  const { MINUTE, HOUR, DAY, WEEK, MONTH, UNSPECIFIED } = Granularity
  const BAND = 'Shaded band is the usual range'
  const FIVE = [1, 2, 3, 4, 5]
  const NONE = Number.NaN

  // The first of January 2024 was a Monday.
  const start = (bucket: number, by: Granularity) =>
    new Date(Date.UTC(2024, 0, 1, bucket * (by === HOUR ? 1 : by === WEEK ? 7 * 24 : 24)))
  const chart = (values: readonly number[], by: Granularity): ChartPoint[] =>
    values.map((value, i) => ({ date: start(i, by), values: [value] }))
  // The server's answer, with a range for each of these buckets.
  const usualIn = (buckets: readonly number[], by = DAY) =>
    create(TrendsUsualRangeSchema, {
      points: buckets.map(i => ({ time: timestampFromDate(start(i, by)), low: 10 + i, high: 20 + i })),
    })
  const read = (answer: TrendsUsualRange | undefined, values: readonly number[], by = DAY, range?: TimeRange) =>
    chartUsual(answer, chart(values, by), { granularity: by, timeZone: 'UTC', range })

  afterEach(() => vi.useRealTimers())

  it.each<[string, readonly number[], Granularity, string]>([
    ['from its first day on', [0, 1, 2, 3, 4], DAY, BAND],
    ['from its second day on', [1, 2, 3, 4], DAY, BAND],
    ['from its third day on', [2, 3, 4], DAY, `${BAND}, after the first 14 days`],
    ['from its third hour on', [2, 3, 4], HOUR, `${BAND}, after the first 14 days`],
    ['from its third week on', [2, 3, 4], WEEK, `${BAND}, after the first 6 weeks`],
    ['but for a day in the middle', [0, 1, 3, 4], DAY, BAND],
    ['by a day that nobody picked, as on a shared board', [0, 1, 2, 3, 4], UNSPECIFIED, BAND],
  ])('has a band %s', (_, ranged, by, caption) => {
    const usual = read(usualIn(ranged, by), FIVE, by)
    expect(usual.caption).toBe(caption)
    const ranges = FIVE.map((_, i) => (ranged.includes(i) ? { low: 10 + i, high: 20 + i } : undefined))
    expect(usual.band).toEqual({ label: 'Usual', ranges })
  })

  it.each<[string, TrendsUsualRange | undefined, readonly number[], Granularity, string]>([
    ['an older server', undefined, FIVE, DAY, "This server can't work out the usual range yet"],
    ['a failed read', create(TrendsUsualRangeSchema, { failed: true }), FIVE, DAY, "Couldn't work out the usual range"],
    ['a chart by month', usualIn([]), FIVE, MONTH, 'The usual range works by hour, day or week'],
    ['a chart by minute of an older server', undefined, FIVE, MINUTE, 'The usual range works by hour, day or week'],
    ['a new project', usualIn([]), FIVE, DAY, 'No usual range yet: it takes 14 days of data'],
    ['a new project by the hour', usualIn([]), FIVE, HOUR, 'No usual range yet: it takes 14 days of data'],
    ['a new project by the week', usualIn([]), FIVE, WEEK, 'No usual range yet: it takes 6 weeks of data'],
    ['a new project with two days over', usualIn([]), [1, 2], DAY, 'No usual range yet: it takes 14 days of data'],
    ['its first day with one', usualIn([4]), FIVE, DAY, 'No usual range yet: it takes 14 days of data'],
    ['its first week with one', usualIn([4], WEEK), FIVE, WEEK, 'No usual range yet: it takes 6 weeks of data'],
    ['no two days side by side', usualIn([0, 2, 4]), FIVE, DAY, "Couldn't work out the usual range"],
    ['a single day among others', usualIn([2]), FIVE, DAY, "Couldn't work out the usual range"],
    ['one day', usualIn([0]), [1], DAY, 'Pick a longer time to see the usual range'],
  ])('has no band and says why for %s', (_, answer, values, by, caption) => {
    expect(read(answer, values, by)).toEqual({ caption })
  })

  // A conversion has no number on a day without a visit, and no range there however old the project is.
  it('takes days without a number for no beginning', () => {
    expect(read(usualIn([2, 3, 4]), [NONE, NONE, 3, 4, 5]).caption).toBe(BAND)
    expect(read(usualIn([3, 4]), [NONE, 2, 3, 4, 5]).caption).toBe(`${BAND}, after the first 14 days`)
  })

  it('takes neither a day that has only begun nor one that is cut for a whole one', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2024, 0, 3, 12)))
    const { band, caption } = read(usualIn([0, 1]), [1, 2, 3])
    expect([band?.ranges.map(Boolean), caption]).toEqual([[true, true, false], BAND])

    const fromNoon = { from: new Date(Date.UTC(2024, 0, 1, 12)), to: new Date() }
    expect(read(usualIn([1]), [1, 2, 3], DAY, fromNoon)).toEqual({
      caption: 'Pick a longer time to see the usual range',
    })
  })

  it.each([
    [
      HOUR,
      'What the same hour on the days before leads you to expect, weekdays and weekends apart. About 9 in 10 hours',
    ],
    [DAY, 'What the four weeks before each day lead you to expect, weekdays and weekends apart. About 9 in 10 days'],
    [WEEK, 'What the eight weeks before each week lead you to expect. About 9 in 10 weeks'],
  ])('explains its band', (by, words) => {
    expect(read(usualIn([0, 1, 2, 3, 4], by), FIVE, by).hint).toBe(`${words} fall inside.`)
  })
})
