import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { ComparePeriod, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { toProtoTimeRange } from '@/lib/timestamp'
import { inZone } from '@/test/timezone'
import {
  buildComparisonQuery,
  compareBlockedReason,
  compareToFromPeriod,
  comparisonRange,
  formatCompareLabel,
  formatComparePeriodLabel,
  noDataText,
  priorPeriodRange,
  untilNow,
} from './compare-query'

// Local-time constructors throughout, so the zone cancels out against a host reporting zone.
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo, d, h, mi)

// Where the date picker ends a finished period.
const endOf = (y: number, mo: number, d: number) => new Date(y, mo, d, 23, 59, 59, 999)

// Host zone, no alignment. Read lazily so it picks up whatever zone inZone installed.
const win = (selected: TimeRange, queried = selected, granularity = Granularity.UNSPECIFIED) => ({
  queried,
  selected,
  granularity,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
})

describe('priorPeriodRange', () => {
  // The reason this rule exists: shifting by the window's own length compared this morning against
  // yesterday evening, so every partial-day delta was a daypart artifact that moved all day.
  it('compares a partial day against the same hours of the day before', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 6, 22), to: at(2026, 6, 22, 9) }))
    expect(prior.from).toEqual(at(2026, 6, 21))
    expect(prior.to).toEqual(at(2026, 6, 21, 9))
  })

  it('leaves a rolling window shifting by its own length', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 6, 21, 9), to: at(2026, 6, 22, 9) }))
    expect(prior.from).toEqual(at(2026, 6, 20, 9))
    expect(prior.to).toEqual(at(2026, 6, 21, 9))
  })

  it('compares a partial week against the same days of the week before', () => {
    // Jul 20 2026 is a Monday; three and a half days in.
    const prior = priorPeriodRange(win({ from: at(2026, 6, 20), to: at(2026, 6, 23, 12) }))
    expect(prior.from).toEqual(at(2026, 6, 13))
    expect(prior.to).toEqual(at(2026, 6, 16, 12))
  })

  it('compares a partial month against the same days of the month before', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 6, 1), to: at(2026, 6, 11, 8) }))
    expect(prior.from).toEqual(at(2026, 5, 1))
    expect(prior.to).toEqual(at(2026, 5, 11, 8))
  })

  it('compares a partial year against the same span of the year before', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 0, 1), to: at(2026, 1, 10) }))
    expect(prior.from).toEqual(at(2025, 0, 1))
    expect(prior.to).toEqual(at(2025, 1, 10))
  })

  // A rolling multi-day window overflows the unit it starts on, so it keeps the length shift.
  it('keeps the length shift for "Last 7 days", which overruns its start unit', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 6, 15), to: at(2026, 6, 22, 9) }))
    expect(prior.from).toEqual(at(2026, 6, 7, 15))
    expect(prior.to).toEqual(at(2026, 6, 15))
  })

  it('lands on the shorter month rather than overflowing into the next', () => {
    const prior = priorPeriodRange(win({ from: at(2026, 2, 1), to: at(2026, 2, 5) }))
    expect(prior.from).toEqual(at(2026, 1, 1))
    expect(prior.to).toEqual(at(2026, 1, 5))
  })

  // Only within an ordinary day: a civil shift changes length across DST or a shorter month.
  it('preserves the elapsed offset within an ordinary day', () => {
    const range = { from: at(2026, 6, 22), to: at(2026, 6, 22, 9, 37) }
    const prior = priorPeriodRange(win(range))
    expect(prior.to.getTime() - prior.from.getTime()).toBe(range.to.getTime() - range.from.getTime())
  })

  // No DST needed: adding March's length onto Feb 1 ran the prior month three days into this one.
  it('ends the prior month before the current one starts', () => {
    const march = win({ from: at(2026, 2, 1), to: endOf(2026, 2, 31) })
    expect(priorPeriodRange(march)).toEqual({ from: at(2026, 1, 1), to: endOf(2026, 1, 28) })
    expect(formatComparePeriodLabel(march)).toBe('vs prior month')
  })

  it('compares a finished month against as many days of a longer one', () => {
    const june = win({ from: at(2026, 5, 1), to: endOf(2026, 5, 30) })
    expect(priorPeriodRange(june)).toEqual({ from: at(2026, 4, 1), to: endOf(2026, 4, 30) })
  })
})

// A calendar unit is only 24h × n long when no transition sits inside it.
describe('priorPeriodRange across DST', () => {
  it('still reads a 25-hour fall-back day as a day', () => {
    inZone('America/Los_Angeles', () => {
      const range = { from: at(2025, 10, 2), to: endOf(2025, 10, 2) }
      expect(formatComparePeriodLabel(win(range))).toBe('vs prior day')
      expect(priorPeriodRange(win(range))).toEqual({ from: at(2025, 10, 1), to: endOf(2025, 10, 1) })
    })
  })

  it('still reads the week the clocks go back as a week', () => {
    inZone('America/New_York', () => {
      // Monday to Sunday.
      const range = { from: at(2026, 9, 26), to: endOf(2026, 10, 1) }
      expect(formatComparePeriodLabel(win(range))).toBe('vs prior week')
      expect(priorPeriodRange(win(range))).toEqual({ from: at(2026, 9, 19), to: endOf(2026, 9, 25) })
    })
  })

  // Rebuilding the end from elapsed ms pushed the prior day 59 minutes into the current one.
  it('keeps the prior window clear of the current one after a short day', () => {
    inZone('America/Los_Angeles', () => {
      const range = { from: at(2025, 2, 10), to: endOf(2025, 2, 10) }
      const prior = priorPeriodRange(win(range))
      expect(prior.to.getTime()).toBeLessThanOrEqual(range.from.getTime())
    })
  })
})

// Classifying the queried window turned "Last 24 hours" into a week or a month for the hour after
// midnight, and nothing showed it: the Overview badge never names the period.
describe('priorPeriodRange ignores the alignment that produced its queried window', () => {
  it('keeps a rolling day rolling when its queried start floors onto a Monday', () => {
    // Jul 20 2026 is a Monday, so "Last 24 hours" read at 00:30 on the 21st floors to Monday 00:00.
    const selected = { from: at(2026, 6, 20, 0, 30), to: at(2026, 6, 21, 0, 30) }
    const queried = { from: at(2026, 6, 20), to: at(2026, 6, 21, 0, 30) }

    expect(formatComparePeriodLabel(win(selected, queried))).toBe('vs prior 24h')
    expect(priorPeriodRange(win(selected, queried)).to).toEqual(queried.from)
  })

  it('keeps a rolling day rolling when its queried start floors onto the 1st', () => {
    const selected = { from: at(2026, 9, 1, 0, 30), to: at(2026, 9, 2, 0, 30) }
    const queried = { from: at(2026, 9, 1), to: at(2026, 9, 2, 0, 30) }

    expect(formatComparePeriodLabel(win(selected, queried))).toBe('vs prior 24h')
    expect(priorPeriodRange(win(selected, queried)).to).toEqual(queried.from)
  })

  // The shift still applies to the queried window, so the two periods stay adjacent.
  it('shifts the queried window, not the selected one', () => {
    const selected = { from: at(2026, 6, 22), to: at(2026, 6, 22, 9, 20) }
    const queried = { from: at(2026, 6, 22), to: at(2026, 6, 22, 9) }
    expect(priorPeriodRange(win(selected, queried)).to).toEqual(at(2026, 6, 21, 9))
  })
})

// A day back from a window floored to Monday lands inside it, and the chart called the overlap the previous period.
describe('priorPeriodRange outgrows a day its buckets floored past', () => {
  // Wednesday Jul 22 2026, read on weekly buckets: sent from Monday the 20th.
  const today = { from: at(2026, 6, 22), to: at(2026, 6, 22, 9) }

  it('goes back a week on weekly buckets', () => {
    const w = win(today, { from: at(2026, 6, 20), to: at(2026, 6, 22, 9) }, Granularity.WEEK)
    expect(priorPeriodRange(w)).toEqual({ from: at(2026, 6, 13), to: at(2026, 6, 15, 9) })
    expect(formatComparePeriodLabel(w)).toBe('vs prior week')
  })

  it('goes back a month on monthly buckets', () => {
    const w = win(today, { from: at(2026, 6, 1), to: at(2026, 6, 22, 9) }, Granularity.MONTH)
    const monthly = create(QueryRequestSchema, { granularity: Granularity.MONTH })
    expect(buildComparisonQuery(monthly, { ...w, byBucket: true }, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 5, 1), to: at(2026, 5, 22, 9) })),
    )
    expect(formatComparePeriodLabel(w)).toBe('vs prior month')
  })

  // Early in the month a week back clears the floored start, and floors to June 1: one bucket of 25 days against two.
  it("goes back a month on a monthly chart even where a week back clears the month's start", () => {
    const w = win(
      { from: at(2026, 6, 2), to: at(2026, 6, 2, 9) },
      { from: at(2026, 6, 1), to: at(2026, 6, 2, 9) },
      Granularity.MONTH,
    )
    const monthly = create(QueryRequestSchema, { granularity: Granularity.MONTH })
    const chart = { ...w, byBucket: true }
    expect(buildComparisonQuery(monthly, chart, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 5, 1), to: at(2026, 5, 2, 9) })),
    )
    expect(formatComparePeriodLabel(chart)).toBe('vs prior month')
    // A total keeps its own length, a week back.
    expect(priorPeriodRange(w)).toEqual({ from: at(2026, 5, 24), to: at(2026, 5, 25, 9) })
  })

  // July on weekly buckets is sent from Monday, June 29. Read on its 30th, a month back ends on June 30, inside it.
  it('ends at the queried start when no whole bucket fits', () => {
    const thisMonth = { from: at(2026, 6, 1), to: at(2026, 6, 30, 9) }
    const w = win(thisMonth, { from: at(2026, 5, 29), to: at(2026, 6, 30, 9) }, Granularity.WEEK)
    expect(priorPeriodRange(w).to).toEqual(at(2026, 5, 29))
  })
})

// Both consumers floor `from` in the reporting zone, so the unit has to be read there too.
describe('priorPeriodRange reads the calendar in the reporting zone', () => {
  it('recognises a reporting-zone midnight the host zone does not share', () => {
    inZone('America/New_York', () => {
      const range = { from: new Date('2026-07-21T18:30:00Z'), to: new Date('2026-07-22T03:30:00Z') }
      const w = { queried: range, selected: range, granularity: Granularity.UNSPECIFIED, timeZone: 'Asia/Kolkata' }

      expect(formatComparePeriodLabel(w)).toBe('vs prior day')
      expect(priorPeriodRange(w).from).toEqual(new Date('2026-07-20T18:30:00Z'))
    })
  })

  it("shifts by the reporting zone's DST rather than the host's", () => {
    inZone('UTC', () => {
      // All of Nov 2 2025 in Los Angeles: a 25-hour day the host zone knows nothing about.
      const range = { from: new Date('2025-11-02T07:00:00Z'), to: new Date('2025-11-03T07:59:59.999Z') }
      const w = {
        queried: range,
        selected: range,
        granularity: Granularity.UNSPECIFIED,
        timeZone: 'America/Los_Angeles',
      }

      expect(formatComparePeriodLabel(w)).toBe('vs prior day')
      expect(priorPeriodRange(w).from).toEqual(new Date('2025-11-01T07:00:00Z'))
    })
  })
})

describe('formatComparePeriodLabel', () => {
  it('names the unit the comparison actually used', () => {
    expect(formatComparePeriodLabel(win({ from: at(2026, 6, 22), to: at(2026, 6, 22, 9) }))).toBe('vs prior day')
    expect(formatComparePeriodLabel(win({ from: at(2026, 6, 20), to: at(2026, 6, 23) }))).toBe('vs prior week')
    expect(formatComparePeriodLabel(win({ from: at(2026, 6, 1), to: at(2026, 6, 11) }))).toBe('vs prior month')
  })

  it('keeps the length phrasing for rolling windows', () => {
    expect(formatComparePeriodLabel(win({ from: at(2026, 6, 21, 9), to: at(2026, 6, 22, 9) }))).toBe('vs prior 24h')
    expect(formatComparePeriodLabel(win({ from: at(2026, 6, 15), to: at(2026, 6, 22, 9) }))).toBe('vs prior 7d')
  })

  it('says weeks only for whole weeks', () => {
    expect(formatComparePeriodLabel(win({ from: at(2026, 10, 20), to: at(2026, 11, 20, 9) }))).toBe('vs prior 30d')
    expect(formatComparePeriodLabel(win({ from: at(2026, 10, 22), to: at(2026, 11, 20, 9) }))).toBe('vs prior 4w')
  })

  it('counts whole days across a clock change', () => {
    inZone('America/New_York', () => {
      expect(formatComparePeriodLabel(win({ from: at(2026, 2, 4), to: at(2026, 2, 11) }))).toBe('vs prior 7d')
      expect(formatComparePeriodLabel(win({ from: at(2026, 2, 3), to: at(2026, 2, 17) }))).toBe('vs prior 2w')
    })
  })
})

// "Last 14 days" read at 20:57 on Mon Dec 14 2026: 14 days plus today's partial day.
const LAST_14 = { from: at(2026, 10, 30), to: at(2026, 11, 14, 20, 57) }
const length = (range: TimeRange) => range.to.getTime() - range.from.getTime()

describe('comparisonRange', () => {
  // The rolling rule: back by the window's own length, so it starts at 03:03 on a Sunday.
  it('leaves the previous period to priorPeriodRange', () => {
    expect(comparisonRange(win(LAST_14), 'prior')).toEqual({ from: at(2026, 10, 15, 3, 3), to: at(2026, 10, 30) })
  })

  // Each offset starts at the same civil time that far back. The end is checked as a length, so a host zone's
  // DST can't move the answer.
  it.each([
    ['1w', at(2026, 10, 23)],
    ['4w', at(2026, 10, 2)],
    ['1m', at(2026, 9, 30)],
    ['1y', at(2025, 10, 30)],
  ] as const)('starts %s back and runs as long as the current window', (offset, from) => {
    const range = comparisonRange(win(LAST_14), offset)
    expect(range.from).toEqual(from)
    expect(length(range)).toBe(length(LAST_14))
  })

  // Moving both ends by a month clamps both to Feb 28 20:00: an empty window.
  it('keeps a month-end window whole', () => {
    const last24 = { from: at(2026, 2, 30, 20), to: at(2026, 2, 31, 20) }
    const range = comparisonRange(win(last24), '1m')
    expect(range.from).toEqual(at(2026, 1, 28, 20))
    expect(length(range)).toBe(length(last24))
  })

  // Feb 29 2028 has no twin a year back, so the window starts on Feb 28.
  it('starts a leap day a year back on Feb 28', () => {
    const leapDay = { from: at(2028, 1, 29), to: at(2028, 1, 29, 9) }
    const range = comparisonRange(win(leapDay), '1y')
    expect(range.from).toEqual(at(2027, 1, 28))
    expect(length(range)).toBe(length(leapDay))
  })

  // Mon Mar 9 2026 00:00 in Los Angeles, the day after its clocks went forward, read from a zone with no DST.
  it('moves civil days in the reporting zone, across its DST change', () => {
    inZone('Asia/Kolkata', () => {
      const day = { from: new Date('2026-03-09T07:00:00Z'), to: new Date('2026-03-10T07:00:00Z') }
      const range = comparisonRange(
        { queried: day, selected: day, granularity: Granularity.UNSPECIFIED, timeZone: 'America/Los_Angeles' },
        '1w',
      )
      expect(range.from).toEqual(new Date('2026-03-02T08:00:00Z'))
    })
  })
})

describe('untilNow', () => {
  const now = at(2026, 6, 10, 9, 17).getTime()

  it.each([
    ['ends today so far at now', at(2026, 6, 10), at(2026, 6, 10, 23, 59), at(2026, 6, 10, 9, 17)],
    ['leaves a window that is over', at(2026, 6, 9), at(2026, 6, 10), at(2026, 6, 10)],
    // Ended at now, it would end before it starts, which the server refuses.
    ["leaves one that hasn't started", at(2026, 6, 11), at(2026, 6, 12), at(2026, 6, 12)],
  ])('%s', (_, from, to, end) => {
    expect(untilNow({ from, to }, now)).toEqual({ from, to: end })
  })
})

describe('formatCompareLabel', () => {
  it('names an offset by how far back it reaches', () => {
    expect(formatCompareLabel(win(LAST_14), '1w')).toBe('vs 1 week ago')
    expect(formatCompareLabel(win(LAST_14), '4w')).toBe('vs 4 weeks ago')
    expect(formatCompareLabel(win(LAST_14), '1m')).toBe('vs 1 month ago')
    expect(formatCompareLabel(win(LAST_14), '1y')).toBe('vs 1 year ago')
  })

  it("keeps the previous period's own label", () => {
    expect(formatCompareLabel(win(LAST_14), 'prior')).toBe('vs prior 2w')
  })
})

describe('noDataText', () => {
  it('names the window that held no data', () => {
    expect(noDataText('1y')).toBe('no data 1 year ago')
    expect(noDataText('52w')).toBe('no data 52 weeks ago')
    expect(noDataText('prior')).toBe('no prior data')
  })
})

describe('buildComparisonQuery', () => {
  const query = create(QueryRequestSchema, {})

  it('sends nothing when compare is off', () => {
    expect(buildComparisonQuery(query, win(LAST_14), 'off')).toBeUndefined()
  })

  // The band is said of the chart's own dates, and the server refreshes a tile's comparison without it.
  it('asks for no usual range, nor for the formula that only that reads', () => {
    const spec = create(InsightQuerySpecSchema, {
      events: ['page_view', 'signup'].map(kind => ({ event: { kind }, hidden: true })),
      formulas: [{ expression: 'B / A' }],
      includeUsualRange: true,
    })
    expect(buildComparisonQuery(create(QueryRequestSchema, { spec }), win(LAST_14), 'prior')?.spec).toMatchObject({
      events: [{ hidden: false }, { hidden: false }],
      formulas: [],
      includeUsualRange: false,
    })
  })

  // The server keeps the answer to that question ready, and takes a flag that is off for another one.
  it.each([true, false, undefined])('leaves the usual range out where the chart has it at %s', includeUsualRange => {
    const events = [{ event: { kind: 'page_view' } }]
    const chart = create(QueryRequestSchema, { spec: { events, includeUsualRange } })
    expect(buildComparisonQuery(chart, win(LAST_14), 'prior')?.spec).toEqual(create(InsightQuerySpecSchema, { events }))
  })

  it('queries the offset window', () => {
    expect(buildComparisonQuery(query, win(LAST_14), '4w')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 10, 2), to: at(2026, 10, 16, 20, 57) })),
    )
  })

  // The server counts from the exact start it's sent. A chart pairs the two windows bucket for bucket, so its earlier
  // one starts on a whole bucket as the current one does; a total keeps the current window's length.
  it("starts a chart's window on a whole bucket, and keeps a total's length", () => {
    const hourly = create(QueryRequestSchema, { granularity: Granularity.HOUR })
    const rolling = win(
      { from: at(2026, 6, 21, 16, 30), to: at(2026, 6, 22, 16, 30) },
      { from: at(2026, 6, 21, 16), to: at(2026, 6, 22, 16, 30) },
    )
    expect(buildComparisonQuery(hourly, { ...rolling, byBucket: true }, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 6, 20, 15), to: at(2026, 6, 21, 16) })),
    )
    expect(buildComparisonQuery(hourly, rolling, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 6, 20, 15, 30), to: at(2026, 6, 21, 16) })),
    )
  })

  // A chart opened by a link can start inside a bucket. The earlier window is then as long as its own.
  it("starts a chart's window inside a bucket where the current one does", () => {
    const daily = create(QueryRequestSchema, { granularity: Granularity.DAY })
    const linked = win({ from: at(2026, 11, 1, 5, 30), to: at(2026, 11, 30, 7) })
    expect(buildComparisonQuery(daily, { ...linked, byBucket: true }, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 10, 2, 4), to: at(2026, 11, 1, 5, 30) })),
    )
  })

  it("starts a weekly chart's window on a Monday", () => {
    const weekly = create(QueryRequestSchema, { granularity: Granularity.WEEK })
    // Last 30 days from a Friday, sent from the Monday before. As long a window before that starts on a Wednesday.
    const last30 = win(
      { from: at(2026, 10, 18, 10), to: at(2026, 11, 18, 10) },
      { from: at(2026, 10, 16), to: at(2026, 11, 18, 10) },
    )
    expect(buildComparisonQuery(weekly, { ...last30, byBucket: true }, 'prior')?.timeRange).toEqual(
      create(TimeRangeSchema, toProtoTimeRange({ from: at(2026, 9, 12), to: at(2026, 10, 16) })),
    )
  })

  it("reads a dashboard tile's stored setting", () => {
    expect(compareToFromPeriod(ComparePeriod.PRIOR)).toBe('prior')
    expect(compareToFromPeriod(ComparePeriod.UNSPECIFIED)).toBe('off')
    expect(compareToFromPeriod(undefined)).toBe('off')
  })
})

describe('compareBlockedReason', () => {
  const counted = (...aggregations: AggregationType[]) =>
    create(InsightQuerySpecSchema, {
      events: aggregations.map(aggregation => ({ event: { kind: 'page_view' }, aggregation })),
    })

  it('lets a chart compare one count or sum', () => {
    expect(compareBlockedReason(DashboardTileViewMode.LINE, counted(AggregationType.TOTAL))).toBeNull()
    expect(compareBlockedReason(DashboardTileViewMode.AREA, counted(AggregationType.SUM))).toBeNull()
    expect(compareBlockedReason(DashboardTileViewMode.LINE, counted(AggregationType.UNIQUE_USERS))).toBeNull()
  })

  it('holds a chart to one series', () => {
    const twoEvents = counted(AggregationType.TOTAL, AggregationType.TOTAL)
    const split = create(InsightQuerySpecSchema, {
      events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
      breakdowns: [{ property: '$os' }],
    })
    expect(compareBlockedReason(DashboardTileViewMode.LINE, twoEvents)).toBe('Needs one event and no breakdown')
    expect(compareBlockedReason(DashboardTileViewMode.LINE, split)).toBe('Needs one event and no breakdown')
  })

  it('lets a chart compare one formula over hidden events', () => {
    const formulas = (hidden: boolean, ...expressions: string[]) =>
      create(InsightQuerySpecSchema, {
        events: [
          { event: { kind: 'visit' }, hidden },
          { event: { kind: 'signup' }, hidden },
        ],
        formulas: expressions.map(expression => ({ expression })),
      })
    const blocked = 'Needs one formula, every event hidden and no breakdown'
    expect(compareBlockedReason(DashboardTileViewMode.LINE, formulas(true, 'B / A'))).toBeNull()
    expect(compareBlockedReason(DashboardTileViewMode.LINE, formulas(false, 'B / A'))).toBe(blocked)
    expect(compareBlockedReason(DashboardTileViewMode.LINE, formulas(true, 'B / A', 'A'))).toBe(blocked)
    const split = create(InsightQuerySpecSchema, {
      events: [{ event: { kind: 'visit' }, hidden: true }],
      formulas: [{ expression: 'A' }],
      breakdowns: [{ property: '$os' }],
    })
    expect(compareBlockedReason(DashboardTileViewMode.LINE, split)).toBe(blocked)
  })

  it('compares no average on a chart', () => {
    for (const aggregation of [
      AggregationType.AVG,
      AggregationType.MIN,
      AggregationType.MAX,
      AggregationType.PER_USER_AVG,
    ]) {
      expect(compareBlockedReason(DashboardTileViewMode.LINE, counted(aggregation))).toBe('Needs a count or a sum')
    }
  })

  // An average of sessions too: its days without any are gaps, in both windows.
  it('compares whatever a chart says of sessions, as one series', () => {
    const { SESSIONS, AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION } = SessionMetric
    const sessions = (metric: SessionMetric, breakdowns: { property: string }[] = []) =>
      create(InsightQuerySpecSchema, { session: { metric }, breakdowns })
    for (const metric of [SESSIONS, AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION]) {
      expect(compareBlockedReason(DashboardTileViewMode.LINE, sessions(metric))).toBeNull()
    }
    expect(compareBlockedReason(DashboardTileViewMode.LINE, sessions(BOUNCE_RATE, [{ property: '$os' }]))).toBe(
      'Needs one event and no breakdown',
    )
  })

  // A view that draws no comparison, or the line an unset view draws.
  it('reads the view a tile draws', () => {
    for (const viewMode of [
      DashboardTileViewMode.BAR_GROUPED,
      DashboardTileViewMode.TABLE,
      DashboardTileViewMode.PIE,
    ]) {
      expect(compareBlockedReason(viewMode, counted(AggregationType.TOTAL))).toBe('Needs a line or area chart')
    }
    expect(compareBlockedReason(DashboardTileViewMode.UNSPECIFIED, counted(AggregationType.TOTAL))).toBeNull()
  })

  it('lets a KPI compare whatever makes up its figure', () => {
    const split = create(InsightQuerySpecSchema, {
      events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.AVG }],
      breakdowns: [{ property: '$os' }],
    })
    expect(compareBlockedReason(DashboardTileViewMode.KPI, split)).toBeNull()
  })

  // Each counts one event, as a line that can be compared does.
  it.each([
    ['how often people did it', InsightType.HOW_OFTEN, DashboardTileViewMode.HOW_OFTEN],
    ['the hours of a week', InsightType.WEEKDAY_HOUR, DashboardTileViewMode.WEEKDAY_HOUR],
    ['who is new and who is lost', InsightType.NEW_AND_LOST, DashboardTileViewMode.NEW_AND_LOST],
  ])('compares nothing with %s, but a trend left on its view is a line', (_, insightType, viewMode) => {
    const events = [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }]
    const asked = (type: InsightType) => create(InsightQuerySpecSchema, { insightType: type, events })
    for (const stored of [viewMode, DashboardTileViewMode.LINE]) {
      expect(compareBlockedReason(stored, asked(insightType))).toBe('Needs a line or area chart')
    }
    expect(compareBlockedReason(viewMode, asked(InsightType.TRENDS))).toBeNull()
  })

  // It would ask for an earlier window that nothing draws.
  it('compares no funnel that was a KPI before', () => {
    const funnel = create(InsightQuerySpecSchema, {
      insightType: InsightType.FUNNEL,
      events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
    })
    expect(compareBlockedReason(DashboardTileViewMode.KPI, funnel)).toBe('Needs a line or area chart')
  })

  it('compares the one line of a funnel over time, whatever view its tile has', () => {
    const overTime = (breakdowns: { property: string }[] = []) =>
      create(InsightQuerySpecSchema, {
        insightType: InsightType.FUNNEL,
        includePoints: true,
        events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
        breakdowns,
      })
    for (const viewMode of [DashboardTileViewMode.BAR_GROUPED, DashboardTileViewMode.KPI]) {
      expect(compareBlockedReason(viewMode, overTime())).toBeNull()
      expect(compareBlockedReason(viewMode, overTime([{ property: '$os' }]))).toBe('Needs no breakdown')
    }
  })
})
