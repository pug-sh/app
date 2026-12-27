import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import { DAY_RANGES, ROLLING_DAYS } from '@/test/retention-answers'
import {
  boardBlockedReason,
  datesBlockedReason,
  nextRange,
  parseDay,
  parseDayRanges,
  type RetentionDays,
  rangeName,
  rowsBlockedReason,
  rowsGranularity,
  sortedRanges,
} from './retention-days'

const { UNSPECIFIED, MINUTE, HOUR, DAY, WEEK, MONTH } = Granularity
const range = (firstDay: number, lastDay: number) => ({ firstDay, lastDay })
const CALENDAR = { rollingDays: false, dayRanges: [] }
const ROLLING = { rollingDays: true, dayRanges: [] }
const RANGES = { rollingDays: false, dayRanges: [range(1, 3), range(4, 7)] }
const ROLLING_RANGES = { ...RANGES, rollingDays: true }

const lastDays = (n: number) => ({ from: new Date(Date.UTC(2026, 11, 26 - n)), to: new Date(Date.UTC(2026, 11, 26)) })

describe('the ranges in an address', () => {
  it('come back in the order they were typed', () => {
    const typed = [
      [8, 14],
      [0, 0],
      [0, 730],
    ]
    expect(parseDayRanges(typed)).toEqual([range(8, 14), range(0, 0), range(0, 730)])
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['an empty list', []],
    ['one number', 7],
    ['a pair outside a list', [1, 3]],
    ['a day alone', [[1]]],
    ['three days', [[1, 2, 3]]],
    ['a range that ends before it starts', [[3, 1]]],
    ['a day before the first', [[-1, 3]]],
    ['a part of a day', [[1, 2.5]]],
    ['a day in words', [['1', '3']]],
    ['a day past the last', [[1, 731]]],
    ['one bad range among good ones', [[1, 3], [4]]],
    ['too many', Array.from({ length: 21 }, () => [1, 3])],
  ])('are none where it has %s', (_, value) => {
    expect(parseDayRanges(value)).toBeUndefined()
  })
})

it('reads a day as it is typed, up to the last one there is', () => {
  expect(['0', ' 7 ', '730', '731', '99999'].map(parseDay)).toEqual([0, 7, 730, 730, 730])
  expect(['', ' ', '-1', '1.5', '1e2', 'a week'].map(parseDay)).toEqual(Array(6).fill(undefined))
})

// The server refuses any other order.
it('sends ranges by their last day, and leaves those that end together as they are', () => {
  const typed = [range(0, 29), range(4, 6), range(0, 6), range(1, 1)]
  expect(sortedRanges(typed)).toEqual([range(1, 1), range(4, 6), range(0, 6), range(0, 29)])
  expect(typed[0]).toEqual(range(0, 29))
})

it('adds the days right after the last range, and as many', () => {
  expect(nextRange([])).toEqual(range(1, 7))
  expect(nextRange([range(1, 3), range(4, 7)])).toEqual(range(8, 11))
  expect(nextRange([range(0, 0)])).toEqual(range(1, 1))
  expect(nextRange([range(700, 720)])).toEqual(range(721, 730))
  expect(nextRange([range(700, 730)])).toEqual(range(730, 730))
})

it('names a range, and one day by itself', () => {
  expect([range(1, 3), range(0, 6), range(3, 3)].map(rangeName)).toEqual(['Days 1–3', 'Days 0–6', 'Day 3'])
})

const refused = (days: RetentionDays, granularity: Granularity) => {
  const asked = create(QueryRequestSchema, {
    granularity,
    spec: {
      ...DAY_RANGES.spec,
      retentionRollingDays: days.rollingDays,
      retentionDayRanges: days.dayRanges.map(({ firstDay, lastDay }) => ({ firstDay, lastDay })),
    },
  })
  const result = validator.validate(QueryRequestSchema, asked)
  return (
    result.kind === 'invalid' && result.violations.some(v => v.ruleId === 'query_request.retention_days_granularity')
  )
}

describe('the size of the rows', () => {
  it.each<[string, RetentionDays]>([
    ['calendar days', CALENDAR],
    ['24-hour days', ROLLING],
    ['ranges', RANGES],
    ['ranges of 24-hour days', ROLLING_RANGES],
  ])('is blocked for %s just where the server refuses it', (_, days) => {
    for (const granularity of [MINUTE, HOUR, DAY, WEEK, MONTH]) {
      expect([granularity, !!rowsBlockedReason(days, granularity)]).toEqual([granularity, refused(days, granularity)])
    }
  })

  it('says why', () => {
    expect(rowsBlockedReason(ROLLING, WEEK)).toBe('24-hour days need a row for each day')
    expect(rowsBlockedReason(ROLLING_RANGES, HOUR)).toBe('Day ranges need a row for each day, week or month')
    expect(rowsBlockedReason(CALENDAR, HOUR)).toBeNull()
  })

  it('is a day where these columns need that, and otherwise as picked', () => {
    const month = lastDays(30)
    expect(rowsGranularity(ROLLING, WEEK, month)).toBe(DAY)
    expect(rowsGranularity(RANGES, HOUR, lastDays(7))).toBe(DAY)
    expect(rowsGranularity(RANGES, WEEK, month)).toBe(WEEK)
    expect(rowsGranularity(ROLLING_RANGES, MONTH, month)).toBe(MONTH)
    expect(rowsGranularity(CALENDAR, HOUR, lastDays(7))).toBe(HOUR)
  })

  // The server refuses days over more than a year, and 24-hour days by week.
  it('has no fit for 24-hour days over more than a year, and says so', () => {
    const years = lastDays(700)
    expect(rowsGranularity(ROLLING, WEEK, years)).toBe(WEEK)
    expect(datesBlockedReason(ROLLING, WEEK)).toBe(
      '24-hour days need a time range of at most 365 days. Pick a shorter one, or use day ranges.',
    )
    for (const days of [CALENDAR, RANGES, ROLLING_RANGES]) expect(datesBlockedReason(days, WEEK)).toBeNull()
    expect(datesBlockedReason(ROLLING, DAY)).toBeNull()
  })
})

describe('a tile on a board', () => {
  type Spec = Exclude<MessageInitShape<typeof InsightQuerySpecSchema>, Message>
  const reason = (spec: Spec, granularity: Granularity) =>
    boardBlockedReason(create(InsightQuerySpecSchema, spec), granularity)

  it('says what to change where its days need another granularity', () => {
    const rolling =
      "24-hour days need a board by day. Set the board's granularity to Day, or use day ranges in this tile."
    for (const granularity of [HOUR, WEEK, MONTH]) expect(reason(ROLLING_DAYS.spec, granularity)).toBe(rolling)
    expect(reason(ROLLING_DAYS.spec, DAY)).toBeUndefined()

    const ranges = "Day ranges need a board by day, week or month. Set the board's granularity to one of these."
    expect(reason(DAY_RANGES.spec, HOUR)).toBe(ranges)
    expect(reason({ ...DAY_RANGES.spec, retentionRollingDays: true }, HOUR)).toBe(ranges)
    for (const granularity of [DAY, WEEK, MONTH]) expect(reason(DAY_RANGES.spec, granularity)).toBeUndefined()
  })

  it('says nothing of any other', () => {
    for (const granularity of [UNSPECIFIED, HOUR, WEEK]) {
      expect(reason({ insightType: InsightType.RETENTION }, granularity)).toBeUndefined()
      expect(reason({ insightType: InsightType.TRENDS }, granularity)).toBeUndefined()
      expect(boardBlockedReason(undefined, granularity)).toBeUndefined()
    }
  })
})
