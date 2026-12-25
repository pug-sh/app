import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  UsualRangePointSchema,
  UsualRangeResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { createFilter } from '@/components/event-filters/filter-model'
import { toProtoTimeRange } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { speak } from '@/test/speak'
import { buildTrafficStatQuery, type NavKind, type TrafficStatId } from './traffic-queries'
import { USUAL_MAX_MS, usualHours, usualRangeQuery, usualSentence, usualWindow } from './usual-range'

const ZONE = 'Asia/Kolkata'
// July 2026 by the clock in Kolkata. The 20th is a Monday.
const at = (day: number, hour = 0, minute = 0, second = 0, ms = 0) =>
  new Date(Date.UTC(2026, 6, day, hour, minute, second, ms) - 5.5 * 3_600_000)

const NOW = at(20, 15, 20, 34)
const TODAY = { from: at(20), to: at(20, 15, 20) }
const LAST_24_HOURS = { from: at(19, 15), to: at(20, 15, 20) }
const YESTERDAY = { from: at(19), to: at(19, 23, 59, 59, 999) }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('usualWindow', () => {
  const { HOUR, DAY } = Granularity

  it.each<[string, TimeRange, Granularity, TimeRange | undefined]>([
    ['Today', TODAY, HOUR, TODAY],
    ['Last 24 hours, from a whole hour', { from: at(19, 15, 20), to: at(20, 15, 20) }, HOUR, LAST_24_HOURS],
    ['Yesterday', YESTERDAY, HOUR, YESTERDAY],
    ['today picked in the calendar', { from: at(20), to: at(20, 23, 59, 59, 999) }, HOUR, { from: at(20), to: NOW }],
    ['25 hours', { from: at(19, 14), to: at(20, 15) }, HOUR, { from: at(19, 14), to: at(20, 15) }],
    ['1 ms longer', { from: at(19, 14), to: at(20, 15, 0, 0, 1) }, HOUR, undefined],
    ['Today in days', TODAY, DAY, undefined],
    ['a range still to come', { from: at(20, 16), to: at(20, 23, 59, 59, 999) }, HOUR, undefined],
  ])('for %s', (_, range, granularity, expected) => {
    expect(usualWindow(range, granularity, ZONE)).toEqual(expected)
  })
})

describe('usualRangeQuery', () => {
  const FILTERS = [createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')]
  const accepts = (query: QueryRequest) => validator.validate(QueryRequestSchema, query).kind === 'valid'

  it.each(['users', 'sessions', 'pageviews'] as const)("asks the chart's own question for %s", stat => {
    const chart = buildTrafficStatQuery('page_view', stat, InsightType.TRENDS, FILTERS)
    const asked = usualRangeQuery(chart, TODAY)
    expect(asked.spec).toEqual({ ...chart.spec, insightType: InsightType.USUAL_RANGE })
    expect(asked.timeRange).toMatchObject(toProtoTimeRange(TODAY)!)
    expect(accepts(asked)).toBe(true)
    expect(chart.spec?.insightType).toBe(InsightType.TRENDS)
  })

  it('stops where the server does', () => {
    const chart = buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS)
    const lasting = (ms: number) => usualRangeQuery(chart, { from: at(19), to: new Date(at(19).getTime() + ms) })
    expect(accepts(lasting(USUAL_MAX_MS))).toBe(true)
    expect(accepts(lasting(USUAL_MAX_MS + 1))).toBe(false)
  })
})

it('keys each range by the start of its hour', () => {
  const points = [
    create(UsualRangePointSchema, { time: timestampFromDate(at(20, 9)), low: 28, high: 41 }),
    create(UsualRangePointSchema, { time: timestampFromDate(at(20, 11)), low: 30, high: 44 }),
    create(UsualRangePointSchema, { low: 1, high: 2 }),
  ]
  expect(usualHours(points)).toEqual(
    new Map([
      [at(20, 9).getTime(), { low: 28, high: 41 }],
      [at(20, 11).getTime(), { low: 30, high: 44 }],
    ]),
  )
})

describe('usualSentence', () => {
  const says = (
    id: TrafficStatId,
    total: number,
    usualTotal: number | undefined,
    window: TimeRange,
    kind: NavKind = 'page_view',
  ) => usualSentence(create(UsualRangeResultSchema, { total, usualTotal }), { id, kind }, window, ZONE)

  it('takes the plural of a count as it is printed', () => {
    speak('ru')
    expect(says('pageviews', 12_341, 12_000, TODAY)).toContain('12,3\u00a0тыс. просмотров страниц')
  })

  it.each<[string, TrafficStatId, number, number, TimeRange]>([
    ['412 visitors by 15:20, usually about 360', 'users', 412, 358.5, TODAY],
    ['0 visitors by 15:20, usually about 360', 'users', 0, 358.5, TODAY],
    ['1 visitor by 09:05, usually about 12', 'users', 1, 12.4, { from: at(20), to: at(20, 9, 5) }],
    ['14 visitors by 00:40, usually about 12', 'users', 14, 12.4, { from: at(20), to: at(20, 0, 40) }],
  ])('names the time on the day so far: %s', (sentence, id, total, usual, window) => {
    expect(says(id, total, usual, window)).toBe(sentence)
  })

  // The address keeps a picked range as times, so Today reloaded an hour later still ends when it was picked.
  it('names the time the count stops at, not the time it is read', () => {
    vi.setSystemTime(at(20, 16, 30))
    expect(says('users', 412, 358.5, TODAY)).toBe('412 visitors by 15:20, usually about 360')
  })

  it.each<[string, string, TrafficStatId, number, number, TimeRange]>([
    ['Last 24 hours', '2,950 visitors, usually about 2,800', 'users', 2950, 2812, LAST_24_HOURS],
    // From a midnight, but not today's.
    [
      'Last 24 hours at 00:40',
      '2,950 visitors, usually about 2,800',
      'users',
      2950,
      2812,
      { from: at(19), to: at(20, 0, 40) },
    ],
    [
      'Today for a viewer in London',
      '412 visitors, usually about 360',
      'users',
      412,
      358.5,
      { from: at(20, 4), to: at(20, 15, 20) },
    ],
    ['Yesterday', '468 sessions, usually about 430', 'sessions', 468, 431, YESTERDAY],
  ])('names no time on %s', (_, sentence, id, total, usual, window) => {
    expect(says(id, total, usual, window)).toBe(sentence)
  })

  it("prints its numbers as the stat tile does, in the project's own words", () => {
    expect(says('pageviews', 12_345, 12_345, TODAY, 'screen_view')).toBe(
      '12.3K screen views by 15:20, usually about 12K',
    )
  })

  it('says nothing without a usual, or with one that rounds to 0', () => {
    expect(says('users', 412, undefined, TODAY)).toBeUndefined()
    expect(says('users', 3, 0.4, { from: at(20), to: at(20, 0, 5) })).toBeUndefined()
  })
})
