import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageDay } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { speak } from '@/test/speak'
import { inZone } from '@/test/timezone'
import { bucketsUpTo, DAY_MS } from './usage-buckets'
import {
  buildUsageSeries,
  CURRENT_PERIOD,
  DEFAULT_RANGE_DAYS,
  formatPeriod,
  formatUtcStamp,
  granularityOptions,
  isLongRange,
  lastNUtcDays,
  orgPeriod,
  periodLabels,
  RANGE_OPTIONS,
  resolveUsageWindow,
  unmeteredTailDays,
} from './usage-helpers'

// Run the UTC assertions outside UTC, where a local-midnight implementation lands on a different
// day. CI runs in UTC, where local and UTC agree and every one of them would pass either way.
// Both directions are covered: west lands a day early, east a day late, and a fix for one does not
// imply a fix for the other.
const WESTERN = 'America/Los_Angeles'
const EASTERN = 'Asia/Kolkata'

const cell = (day: string, projectId: string, eventCount: number) =>
  ({ day: timestampFromDate(new Date(day)), projectId, eventCount: BigInt(eventCount) }) as UsageDay

const range = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })

const named = (id: string) => `Project ${id}`

describe('lastNUtcDays', () => {
  it('spans exactly n UTC days and ends after today', () => {
    const { from, to } = lastNUtcDays(30)
    expect(to.getTime() - from.getTime()).toBe(30 * DAY_MS)
    expect(from.toISOString()).toMatch(/T00:00:00\.000Z$/)
    expect(to.getTime()).toBeGreaterThan(Date.now())
  })

  it('keeps every preset under the request cap', () => {
    for (const { value } of RANGE_OPTIONS) {
      const { from, to } = lastNUtcDays(value)
      expect(to.getTime() - from.getTime()).toBeLessThanOrEqual(400 * DAY_MS)
    }
  })

  // Pinned: local and UTC dates only disagree for part of the day, so an unpinned test mostly passes the bug.
  describe('anchoring, with the clock pinned', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('anchors on the UTC day west of UTC, where local is still on the previous date', () => {
      inZone(WESTERN, () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-08-13T04:00:00Z')) // 21:00 on Aug 12 in Los Angeles
        const { from, to } = lastNUtcDays(30)

        // Local day parts would floor to Aug 12 and close the window a day early.
        expect(to.toISOString()).toBe('2026-08-14T00:00:00.000Z')
        expect(from.toISOString()).toBe('2026-07-15T00:00:00.000Z')
      })
    })

    it('anchors on the UTC day east of UTC, where local has already rolled over', () => {
      inZone(EASTERN, () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-08-13T20:00:00Z')) // 01:30 on Aug 14 in Kolkata
        const { from, to } = lastNUtcDays(30)

        // Local day parts would floor to Aug 14 and close the window a day late.
        expect(to.toISOString()).toBe('2026-08-14T00:00:00.000Z')
        expect(from.toISOString()).toBe('2026-07-15T00:00:00.000Z')
      })
    })
  })
})

describe('unmeteredTailDays', () => {
  const window = () => range('2026-08-01T00:00:00Z', '2026-08-11T00:00:00Z')

  it('counts the days the chart fills with zero because the meter never reached them', () => {
    // Meter last ran on the 5th, so the 6th through the 10th are unmetered rather than empty.
    expect(unmeteredTailDays(window(), new Date('2026-08-05T06:00:00Z'))).toBe(5)
  })

  it('is zero once the meter has run through the end of the window', () => {
    expect(unmeteredTailDays(window(), new Date('2026-08-10T23:00:00Z'))).toBe(0)
  })

  it('is zero when the meter has never run', () => {
    expect(unmeteredTailDays(window(), null)).toBe(0)
  })

  it("stops at today, so a billing period's days not yet reached are not called unmetered", () => {
    const period = range('2026-08-01T00:00:00Z', '2026-09-01T00:00:00Z')
    const now = new Date('2026-08-10T12:00:00Z')
    expect(unmeteredTailDays(period, new Date('2026-08-10T06:00:00Z'), now)).toBe(0)
    // Last ran on the 8th: the 9th and today are unmetered, the 21 days after today are not.
    expect(unmeteredTailDays(period, new Date('2026-08-08T06:00:00Z'), now)).toBe(2)
  })

  it('counts only the days the chart shows when the meter stopped before the window began', () => {
    expect(unmeteredTailDays(window(), new Date('2026-07-20T06:00:00Z'), new Date('2026-08-10T12:00:00Z'))).toBe(10)
  })
})

describe('orgPeriod', () => {
  const ms = (iso: string) => new Date(iso).getTime()

  it('covers whole UTC days and leaves the renewal day to the next period', () => {
    const period = orgPeriod(ms('2026-10-08T09:30:00Z'), ms('2026-11-08T09:30:00Z'), true)
    expect(period?.from.toISOString()).toBe('2026-10-08T00:00:00.000Z')
    expect(period?.to.toISOString()).toBe('2026-11-08T00:00:00.000Z')
  })

  // 02:00 UTC is still the previous evening in Los Angeles, so local day parts would start a day early.
  it('floors on the UTC day west of UTC', () => {
    inZone(WESTERN, () => {
      const period = orgPeriod(ms('2026-10-08T02:00:00Z'), ms('2026-11-08T02:00:00Z'), true)
      expect(period?.from.toISOString()).toBe('2026-10-08T00:00:00.000Z')
      expect(period?.to.toISOString()).toBe('2026-11-08T00:00:00.000Z')
    })
  })

  it('says billing only for a billing period', () => {
    expect(orgPeriod(ms('2026-10-08T00:00:00Z'), ms('2026-11-08T00:00:00Z'), true)?.label).toBe(
      'Current billing period',
    )
    expect(orgPeriod(ms('2026-10-08T00:00:00Z'), ms('2026-11-08T00:00:00Z'), false)?.label).toBe('Current period')
    expect(orgPeriod(ms('2026-10-08T00:00:00Z'), ms('2026-11-08T00:00:00Z'), true)?.unit).toBe('Billing period')
    expect(orgPeriod(ms('2026-10-08T00:00:00Z'), ms('2026-11-08T00:00:00Z'), false)?.unit).toBe('Period')
  })

  it('is null without both ends', () => {
    expect(orgPeriod(undefined, ms('2026-11-08T09:30:00Z'), true)).toBeNull()
    expect(orgPeriod(ms('2026-10-08T09:30:00Z'), undefined, true)).toBeNull()
  })

  it('is null for a period with no whole day in it', () => {
    expect(orgPeriod(ms('2026-10-08T09:30:00Z'), ms('2026-10-08T20:00:00Z'), true)).toBeNull()
  })

  it("is null past the request's 400-day cap, which no window could load", () => {
    expect(orgPeriod(ms('2026-10-08T09:30:00Z'), ms('2027-11-20T09:30:00Z'), true)).toBeNull()
  })
})

describe('resolveUsageWindow', () => {
  const period = {
    ...range('2026-12-17T00:00:00Z', '2027-01-17T00:00:00Z'),
    label: 'Current billing period',
    unit: 'Billing period',
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T14:20:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('follows the period until another range is picked', () => {
    expect(resolveUsageWindow(CURRENT_PERIOD, period, 'period')).toEqual({
      key: CURRENT_PERIOD,
      granularity: 'day',
      range: { from: period.from, to: period.to },
      periodLabel: 'Current billing period',
    })
    expect(resolveUsageWindow(90, period, 'period').key).toBe(90)
  })

  it('falls back to the default without a period', () => {
    expect(resolveUsageWindow(CURRENT_PERIOD, null, 'period').key).toBe(DEFAULT_RANGE_DAYS)
  })

  it('goes by whole billing periods over a long range, the last of them running', () => {
    const year = resolveUsageWindow(365, period, 'period')
    expect(year).toMatchObject({ key: 365, granularity: 'period', granularityLabel: 'Billing period' })
    expect(year.range).toEqual(range('2026-01-17T00:00:00Z', '2027-01-17T00:00:00Z'))
    expect(year.buckets).toEqual(bucketsUpTo(period, 12))

    const half = resolveUsageWindow(180, period, 'period')
    expect(half.range).toEqual(range('2026-07-17T00:00:00Z', '2027-01-17T00:00:00Z'))
    expect(half.buckets).toHaveLength(6)
  })

  it('goes by whole months over a long range, the last of them running', () => {
    const year = resolveUsageWindow(365, period, 'month')
    expect(year).toMatchObject({ key: 365, granularity: 'month' })
    expect(year.range).toEqual(range('2026-02-01T00:00:00Z', '2027-02-01T00:00:00Z'))
    expect(year.buckets).toHaveLength(12)

    const half = resolveUsageWindow(180, period, 'month')
    expect(half.range).toEqual(range('2026-08-01T00:00:00Z', '2027-02-01T00:00:00Z'))
    expect(half.buckets).toHaveLength(6)
  })

  it('goes by month where no period is known', () => {
    const year = resolveUsageWindow(365, null, 'period')
    expect(year).toEqual(resolveUsageWindow(365, null, 'month'))
    expect(year.granularity).toBe('month')
  })

  it.each([180, 365] as const)('goes by day over the last %i days when that is picked', days => {
    expect(resolveUsageWindow(days, period, 'day')).toEqual({
      key: days,
      granularity: 'day',
      range: lastNUtcDays(days),
    })
  })

  it('goes by day over a shorter range, whatever is picked for a long one', () => {
    for (const days of [30, 90] as const) {
      expect(resolveUsageWindow(days, period, 'month')).toEqual(resolveUsageWindow(days, period, 'day'))
      expect(resolveUsageWindow(days, period, 'month').range).toEqual(lastNUtcDays(days))
    }
  })

  // 400 days are the most a request can ask for, and the meter keeps about 390.
  it('never asks for more days than are kept', () => {
    for (const { value } of RANGE_OPTIONS.filter(option => isLongRange(option.value))) {
      for (let day = 1; day <= 31; day++) {
        const running = { ...period, from: new Date(Date.UTC(2026, 11, day)), to: new Date(Date.UTC(2027, 0, day)) }
        for (const granularity of ['period', 'month', 'day'] as const) {
          const { from, to } = resolveUsageWindow(value, running, granularity).range
          expect(to.getTime() - from.getTime()).toBeLessThanOrEqual(390 * DAY_MS)
        }
      }
    }
  })
})

describe('the ways to split a long range', () => {
  it('are for 6 and 12 months', () => {
    expect(RANGE_OPTIONS.map(({ value }) => value).filter(isLongRange)).toEqual([180, 365])
    expect(isLongRange(CURRENT_PERIOD)).toBe(false)
  })

  it('have the period first, where one is known', () => {
    expect(granularityOptions('Billing period')).toEqual([
      { label: 'Billing period', value: 'period' },
      { label: 'Month', value: 'month' },
      { label: 'Day', value: 'day' },
    ])
    expect(granularityOptions(undefined).map(({ value }) => value)).toEqual(['month', 'day'])
  })
})

describe('periodLabels', () => {
  const buckets = bucketsUpTo(range('2026-12-17T00:00:00Z', '2027-01-17T00:00:00Z'), 3)
  const [october, , december] = buckets

  it('names a period by its first day on the axis, and by both its ends under the pointer', () => {
    const { axis, tooltip, title } = periodLabels(buckets)
    expect(axis(december.from)).toBe('Dec 17')
    // One word to the pill, which splits a label at its first space.
    expect(tooltip(december.from)).toBe('Dec\u00a017\u00a0–\u00a0Jan\u00a016')
    expect(title(december.from)).toBe('Dec 17, 2026 – Jan 16, 2027')
    expect(title(october.from)).toBe('Oct 17 – Nov 16, 2026')
  })

  it('holds the UTC days west of UTC', () => {
    inZone(WESTERN, () => {
      const { axis, tooltip } = periodLabels(buckets)
      expect(axis(december.from)).toBe('Dec 17')
      expect(tooltip(december.from)).toBe('Dec\u00a017\u00a0–\u00a0Jan\u00a016')
    })
  })
})

describe('buildUsageSeries', () => {
  it('emits one point per UTC day, filling days with no row', () => {
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'a', 10), cell('2026-08-03T00:00:00Z', 'a', 5)],
      range('2026-08-01T00:00:00Z', '2026-08-04T00:00:00Z'),
      named,
    )

    expect(series.points.map(p => p.values[0])).toEqual([10, 0, 5])
    expect(series.points.map(p => p.date.toISOString().slice(0, 10))).toEqual([
      '2026-08-01',
      '2026-08-02',
      '2026-08-03',
    ])
    // Summed across days, not overwritten by the last one.
    expect(series.projectTotals[0].total).toBe(15)
    expect(series.windowTotal).toBe(15)
  })

  it('marks the days after today pending rather than zero', () => {
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'a', 10)],
      range('2026-08-01T00:00:00Z', '2026-08-05T00:00:00Z'),
      named,
      new Date('2026-08-02T12:00:00Z'),
    )

    expect(series.points.map(p => !!p.pending)).toEqual([false, false, true, true])
  })

  it('ignores cells outside the range so totals match the points', () => {
    const series = buildUsageSeries(
      [cell('2026-01-15T00:00:00Z', 'a', 1_000_000), cell('2026-08-01T00:00:00Z', 'a', 50)],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      named,
    )

    expect(series.windowTotal).toBe(50)
    expect(series.projectTotals).toEqual([{ projectId: 'a', name: 'Project a', total: 50, seriesIndex: 0 }])
  })

  // The lower bound alone carries the test above, so the exclusive upper bound needs its own: a
  // cell dated exactly `to` would reach the totals but never reach a bar, because the day loop
  // stops at `t < toMs`.
  it('excludes a cell dated exactly the exclusive upper bound', () => {
    const series = buildUsageSeries(
      [cell('2026-08-02T00:00:00Z', 'a', 999), cell('2026-08-01T00:00:00Z', 'a', 5)],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      named,
    )

    expect(series.windowTotal).toBe(5)
    expect(series.outOfWindow).toBe(1)
  })

  // Anything that reaches the totals must reach a bar, or the headline covers a wider window than the chart.
  it('keeps the window total equal to the sum of every plotted value', () => {
    const series = buildUsageSeries(
      [
        cell('2026-07-31T00:00:00Z', 'a', 1000),
        cell('2026-08-01T00:00:00Z', 'a', 5),
        cell('2026-08-01T00:00:00Z', 'b', 7),
        cell('2026-08-02T00:00:00Z', 'a', 2000),
      ],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      named,
    )

    const plotted = series.points.reduce((sum, p) => sum + p.values.reduce((a, b) => a + b, 0), 0)
    expect(plotted).toBe(series.windowTotal)
    expect(series.windowTotal).toBe(12)
    expect(series.outOfWindow).toBe(2)
  })

  it('keeps each project in its own series on a shared day', () => {
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'a', 10), cell('2026-08-01T00:00:00Z', 'b', 4)],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      named,
    )

    expect(series.names).toEqual(['Project a', 'Project b'])
    expect(series.points[0].values).toEqual([10, 4])
    expect(series.windowTotal).toBe(14)
  })

  it('orders projects by total, descending', () => {
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'small', 1), cell('2026-08-01T00:00:00Z', 'big', 99)],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      named,
    )

    expect(series.projectTotals.map(p => p.projectId)).toEqual(['big', 'small'])
  })

  // Names sort opposite to ids, so only an id tie-break passes.
  it('breaks equal totals by project id, which is stable before names load', () => {
    const inverted = (id: string) => (id === 'zulu' ? 'Alpha Corp' : 'Zulu Corp')
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'zulu', 5), cell('2026-08-01T00:00:00Z', 'alpha', 5)],
      range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'),
      inverted,
    )

    expect(series.projectTotals.map(p => p.projectId)).toEqual(['alpha', 'zulu'])
  })

  it('numbers charted projects by series and leaves folded ones unnumbered', () => {
    const daily = Array.from({ length: 8 }, (_, i) => cell('2026-08-01T00:00:00Z', `p${i}`, 100 - i))
    const series = buildUsageSeries(daily, range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'), named)

    expect(series.projectTotals.map(p => p.seriesIndex)).toEqual([0, 1, 2, 3, 4, 5, null, null])
  })

  it('folds projects past the charted maximum into one series', () => {
    const daily = Array.from({ length: 9 }, (_, i) => cell('2026-08-01T00:00:00Z', `p${i}`, 100 - i))
    const series = buildUsageSeries(daily, range('2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'), named)

    expect(series.names).toHaveLength(7)
    expect(series.names.at(-1)).toBe('Other projects')
    // p6 + p7 + p8
    expect(series.points[0].values.at(-1)).toBe(94 + 93 + 92)
    expect(series.projectTotals).toHaveLength(9)
    // Folded projects still count toward the total the share column divides by.
    expect(series.windowTotal).toBe(864)
  })

  it('buckets a cell by its UTC day, not the local one', () => {
    inZone(WESTERN, () => {
      const series = buildUsageSeries(
        [cell('2026-08-02T00:00:00Z', 'a', 7)],
        range('2026-08-01T00:00:00Z', '2026-08-03T00:00:00Z'),
        named,
      )

      expect(series.points.map(p => p.values[0])).toEqual([0, 7])
      expect(series.points.map(p => p.date.toISOString().slice(0, 10))).toEqual(['2026-08-01', '2026-08-02'])
    })
  })

  it('has no series and no points for an empty window', () => {
    const series = buildUsageSeries([], range('2026-08-01T00:00:00Z', '2026-08-01T00:00:00Z'), named)

    expect(series.names).toEqual([])
    expect(series.points).toEqual([])
    expect(series.windowTotal).toBe(0)
  })

  it('still sums one project across different days', () => {
    const series = buildUsageSeries(
      [cell('2026-08-01T00:00:00Z', 'a', 10), cell('2026-08-02T00:00:00Z', 'a', 5)],
      range('2026-08-01T00:00:00Z', '2026-08-03T00:00:00Z'),
      named,
    )

    expect(series.windowTotal).toBe(15)
    expect(series.outOfWindow).toBe(0)
  })

  describe('by whole buckets', () => {
    const buckets = bucketsUpTo(range('2026-12-17T00:00:00Z', '2027-01-17T00:00:00Z'), 3)
    const window = { from: buckets[0].from, to: buckets[2].to }
    const meteredAt = new Date('2027-01-12T14:08:00Z')

    it('has one point for each, which add up to the total', () => {
      const series = buildUsageSeries(
        [
          cell('2026-10-17T00:00:00Z', 'a', 10),
          cell('2026-11-16T00:00:00Z', 'a', 5),
          cell('2026-11-17T00:00:00Z', 'b', 7),
          cell('2027-01-12T00:00:00Z', 'a', 100),
        ],
        window,
        named,
        meteredAt,
        buckets,
      )

      expect(series.names).toEqual(['Project a', 'Project b'])
      expect(series.points.map(({ date, values }) => [date, ...values])).toEqual([
        [buckets[0].from, 15, 0],
        [buckets[1].from, 0, 7],
        [buckets[2].from, 100, 0],
      ])
      expect(series.windowTotal).toBe(122)
      // Of which the last can still rise.
      expect(series.openEnd?.from).toBe(2)
    })

    // The answer doesn't say when counting began, so its first row does.
    it('has no number for one before the first counted day, nor for one the meter has not reached', () => {
      const pending = (daily: UsageDay[], at: Date) =>
        buildUsageSeries(daily, window, named, at, buckets).points.map(point => !!point.pending)
      expect(pending([cell('2026-11-20T00:00:00Z', 'a', 1)], meteredAt)).toEqual([true, false, false])
      expect(pending([cell('2026-10-20T00:00:00Z', 'a', 1)], new Date('2026-12-16T23:00:00Z'))).toEqual([
        false,
        false,
        true,
      ])
    })

    it('names a day outside the window as missing, as by day', () => {
      const daily = [cell('2026-10-16T00:00:00Z', 'a', 1000), cell('2026-10-17T00:00:00Z', 'a', 5)]
      const series = buildUsageSeries(daily, window, named, meteredAt, buckets)
      expect(series.outOfWindow).toBe(1)
      expect(series.windowTotal).toBe(5)
    })
  })
})

describe('formatPeriod', () => {
  it('names the last day of the period, not the exclusive bound', () => {
    const label = formatPeriod(new Date('2026-08-01T00:00:00Z'), new Date('2026-09-01T00:00:00Z'))
    expect(label).toBe('Aug 1 – Aug 31, 2026')
  })

  it('gives the start its year when the window crosses one', () => {
    const label = formatPeriod(new Date('2025-10-14T00:00:00Z'), new Date('2026-10-14T00:00:00Z'))
    expect(label).toBe('Oct 14, 2025 – Oct 13, 2026')
  })

  // A Chinese date begins with its year, so "8月1日 – 2026年8月31日" would give it to the last day alone.
  it.each([
    ['zh', '2026年8月1日 – 8月31日', '2025年10月14日 – 2026年10月13日'],
    ['pt', '1 de ago. – 31 de ago. de 2026', '14 de out. de 2025 – 13 de out. de 2026'],
  ] as const)('gives the year of both days where %s reads it', (language, ofOneYear, ofTwo) => {
    speak(language)
    expect(formatPeriod(new Date('2026-08-01T00:00:00Z'), new Date('2026-09-01T00:00:00Z'))).toBe(ofOneYear)
    expect(formatPeriod(new Date('2025-10-14T00:00:00Z'), new Date('2026-10-14T00:00:00Z'))).toBe(ofTwo)
  })

  it('holds the UTC boundary west of UTC', () => {
    inZone(WESTERN, () => {
      const label = formatPeriod(new Date('2026-08-01T00:00:00Z'), new Date('2026-09-01T00:00:00Z'))
      expect(label).toBe('Aug 1 – Aug 31, 2026')
      expect(formatUtcStamp(new Date('2026-08-12T02:15:00Z'))).toBe('Aug 12, 02:15 UTC')
    })
  })
})
