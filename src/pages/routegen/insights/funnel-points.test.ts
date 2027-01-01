import { create } from '@bufbuild/protobuf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FunnelResultSchema, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { daysFrom, KINDS, overTimeFrom, pointsAnswer, repeat } from '@/test/funnel-points'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import {
  compareRates,
  firstShown,
  hasRate,
  isQuiet,
  likelyBand,
  type OverTime,
  overTimeOf,
  peopleABucket,
  rateFigures,
  ratesOf,
  rateTrend,
  rateTrendBlocked,
  rateTrendNeeds,
  waysToFinal,
} from './funnel-points'
import type { Counted } from './still-counting'

const { HOUR, DAY, WEEK, MONTH } = Granularity
const HOUR_MS = 3_600_000

const at = (time: string) => new Date(`${time}Z`)
const NOW = at('2026-12-31T15:20:00')
const upToNow = (from: Date, label = 'Last 30 days'): Counted => ({ range: { from, to: NOW, label }, at: NOW })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('the buckets of a funnel over time', () => {
  it('has a gap where nobody started, and where too few did to say anything', () => {
    const { dates, lines } = overTimeFrom('300/90 - 9/3 10/5', daysFrom('2026-12-01', 4))
    expect(dates).toEqual(daysFrom('2026-12-01', 4))
    expect(lines[0].started).toEqual([300, 0, 9, 10])
    expect(ratesOf(lines[0])).toEqual([0.3, Number.NaN, Number.NaN, 0.5])
  })

  it('goes from the first day that was asked for to the last, whoever started on them', () => {
    const starts = daysFrom('2026-12-28', 4)
    const { dates, lines } = overTimeFrom('- 40/10 - -', starts, { counted: upToNow(starts[0]), limit: 1 })
    expect(dates).toEqual(starts)
    expect(lines[0].started).toEqual([0, 40, 0, 0])
  })

  it('has every part in the order of the funnel, in its own color, and the rest last', () => {
    const starts = daysFrom('2026-12-01', 2)
    const { lines } = overTimeFrom({ $others: '500/50 500/50', DE: '20/5 -', IN: '90/9 80/8' }, starts)
    expect(lines.map(({ breakdown, color }) => [breakdown.$country, color])).toEqual([
      ['IN', getIndexedColor(0)],
      ['DE', getIndexedColor(1)],
      ['$others', OTHERS_SERIES_COLOR],
    ])
    expect(lines.map(({ started }) => started)).toEqual([
      [90, 80],
      [20, 0],
      [500, 500],
    ])
  })

  // On November 1 the clocks go back in New York, whatever they do where the browser is.
  it('keeps to the days of the project where the clocks change', () => {
    const starts = daysFrom('2026-10-31', 4, 'America/New_York')
    const { dates } = overTimeFrom('30/3 - - 40/4', starts, { timeZone: 'America/New_York' })
    expect(dates).toEqual(starts)
    expect(dates[2].getTime() - dates[1].getTime()).toBe(25 * HOUR_MS)
  })

  it('has the names of its steps, and the rate of the funnel itself, which has each person once', () => {
    const starts = daysFrom('2026-12-01', 2)
    const { steps, lines } = overTimeFrom('300/90 300/90', starts, { kinds: ['app_open', ''], once: '400/130' })
    expect(steps).toEqual(['app_open', 'Step 2'])
    expect(lines[0].once).toBe(0.325)
  })

  it('has the name of a saved event for a step of one, also where it splits the funnel', () => {
    const kinds = ['app_open', SIGNED_UP_KIND, 'purchase']
    const nameOf = (kind: string) => (kind === SIGNED_UP_KIND ? 'Signed up' : kind)
    const { steps, from } = overTimeFrom('40/10', daysFrom('2026-12-01', 1), { kinds, nameOf, splitStep: 2 })
    expect(steps).toEqual(['app_open', 'Signed up', 'purchase'])
    expect(from).toBe('Signed up')
  })

  it('goes from the later step that splits the funnel, without whoever never got there', () => {
    const kinds = ['visit', 'cart', 'visit', 'order']
    const parts = { DE: '40/10 50/20', IN: '90/30 80/40' }
    const split = overTimeFrom(parts, daysFrom('2026-12-01', 2), { kinds, splitStep: 3, never: 500 })
    // Its second visit, as the funnel's other views call it.
    expect(split.from).toBe('visit (2)')
    expect(split.lines.map(({ breakdown, started, once }) => [breakdown.$country, started, once])).toEqual([
      ['IN', [90, 80], 70 / 170],
      ['DE', [40, 50], 30 / 90],
    ])
    expect(overTimeFrom(parts, daysFrom('2026-12-01', 2), { kinds }).from).toBeUndefined()
  })

  it('is nothing from a server that has none to give', () => {
    const asked = {
      kinds: KINDS,
      nameOf: (kind: string) => kind,
      granularity: DAY,
      timeZone: 'UTC',
      range: undefined,
      counted: undefined,
    }
    const old = create(FunnelResultSchema, { series: pointsAnswer({ '': '300/90' }, daysFrom('2026-12-01', 1)).series })
    expect(overTimeOf(old, asked)).toBeUndefined()
    expect(overTimeOf(create(FunnelResultSchema, { conversionWindow: { seconds: 60n } }), asked)).toMatchObject({
      dates: [],
      steps: KINDS,
      lines: [],
    })
  })
})

describe('what can still rise', () => {
  const starts = daysFrom('2026-12-23', 9)
  // The 23rd is over since the 24th, and had its seven days at the end of the 30th.
  const week = `300/90 ${repeat(8, '300/60+')}`

  it('starts with the first day that not everybody had their time on', () => {
    const { final, open } = overTimeFrom(week, starts, { counted: upToNow(starts[0]) })
    expect(final).toBe(1)
    expect(open).toMatchObject({ from: 1, to: NOW, dates: starts })
    // Whoever starts at the last moment of a day has seven more, also on the one that is still running.
    expect(open?.endOf(1)).toEqual(at('2027-01-01T00:00:00'))
    expect(open?.endOf(8)).toEqual(at('2027-01-08T00:00:00'))
  })

  it('ends where the dates do, if they stop inside a day', () => {
    const to = at('2026-12-31T12:00:00')
    const { open } = overTimeFrom(week, starts, { counted: { range: { from: starts[0], to }, at: NOW } })
    expect(open?.endOf(7)).toEqual(at('2027-01-07T00:00:00'))
    expect(open?.endOf(8)).toEqual(at('2027-01-07T12:00:00'))
  })

  it('is nothing once every day has had its time', () => {
    const range = { from: starts[0], to: at('2026-12-31T23:59:59.999') }
    const all = overTimeFrom(repeat(9, '300/60'), starts, { counted: { range, at: at('2027-02-01T10:00:00') } })
    expect(all.final).toBe(9)
    expect(all.open).toBeUndefined()
  })

  it('is everything while no day has', () => {
    const { final, open } = overTimeFrom(repeat(8, '300/60+'), daysFrom('2026-12-24', 8), {
      counted: upToNow(at('2026-12-24T00:00:00'), 'Last 7 days'),
    })
    expect(final).toBe(0)
    expect(open?.from).toBe(0)
    expect(open?.endOf(0)).toEqual(at('2027-01-01T00:00:00'))
  })

  // The server says of each point whether it can rise, and there is none for a day like that.
  it.each([
    ['before those that can', '300/90 - 300/60+', '2026-12-22', 2],
    ['among those that can', '300/90 300/60+ - 300/60+', '2026-12-23', 1],
    ['at the end', '300/90 300/60+ - -', '2026-12-23', 1],
    ['after the last that can’t', '300/90 - - -', '2026-12-23', 1],
  ])('knows of a day that nobody started on: %s', (_, buckets, first, final) => {
    const starts = daysFrom(first, buckets.split(' ').length)
    expect(overTimeFrom(buckets, starts, { counted: upToNow(starts[0]) }).final).toBe(final)
  })

  // As of a board opened on yesterday's answer.
  it('goes by when the answer was made, not by the clock', () => {
    const made = at('2026-12-30T09:00:00')
    const counted = { range: { from: starts[0], to: NOW, label: 'Last 30 days' }, at: made }
    const { final, open } = overTimeFrom('- 300/60+', starts, { counted })
    expect(final).toBe(0)
    expect(open?.to).toEqual(made)
  })

  it('goes by the hour with an hour to convert', () => {
    const hours = Array.from({ length: 16 }, (_, i) => new Date(at('2026-12-31T00:00:00').getTime() + i * HOUR_MS))
    const { final, open } = overTimeFrom(`${repeat(14, '40/4')} 40/4+ 30/1+`, hours, {
      granularity: HOUR,
      counted: upToNow(hours[0], 'Today'),
      limit: 1,
    })
    expect(final).toBe(14)
    expect(open?.endOf(14)).toEqual(at('2026-12-31T16:00:00'))
  })
})

describe('its figures', () => {
  const figures = (buckets: string) => {
    const { lines, final } = overTimeFrom(buckets, daysFrom('2026-12-01', buckets.split(' ').length))
    return rateFigures(lines[0], final)
  }

  it('count everybody together, so a day with many weighs more than one with few', () => {
    expect(figures('100/10 900/450 - 5/5')).toEqual({
      started: 1005,
      converted: 465,
      rate: 465 / 1005,
      highest: 0.5,
      lowest: 0.1,
    })
  })

  it('leave out the days that can still rise', () => {
    const { started, rate, highest, lowest } = figures('100/10 100/20 100/0+ 100/90+')
    expect([started, rate, highest, lowest]).toEqual([200, 0.15, 0.2, 0.1])
  })

  it('have no highest and lowest with one day to choose from', () => {
    expect(figures('100/10 9/9 100/5+')).toMatchObject({ highest: undefined, lowest: undefined })
  })

  it('have no rate where nobody started, or no day is final', () => {
    expect(figures('100/10+').rate).toBeNaN()
    expect(figures('- - 100/10+').rate).toBeNaN()
  })
})

describe('how many people it takes', () => {
  const line = (buckets: string) => {
    const { lines, final } = overTimeFrom(buckets, daysFrom('2026-12-01', buckets.split(' ').length))
    return [lines[0], final] as const
  }

  it('goes by a usual day, not by one with many', () => {
    expect(peopleABucket(...line('20/2 30/3 9000/900'))).toBe(30)
    expect(isQuiet(...line('20/2 30/3 9000/900'))).toBe(true)
    expect(isQuiet(...line('99/2 100/3 20/2 100/2'))).toBe(true)
    expect(isQuiet(...line('100/2 100/3 20/2'))).toBe(false)
  })

  it('goes by the final days, and by all of them where none is', () => {
    expect(isQuiet(...line('20/2 20/3 900/3+ 900/3+ 900/3+'))).toBe(true)
    expect(isQuiet(...line('20/2+ 900/3+ 900/3+'))).toBe(false)
  })

  it('takes ten in one bucket for a rate at all', () => {
    expect(hasRate({ started: [9, 0, 9] })).toBe(false)
    expect(hasRate({ started: [9, 0, 10] })).toBe(true)
  })

  const shown = (parts: Record<string, string>) => {
    const { lines, final } = overTimeFrom(parts, daysFrom('2026-12-01', 3))
    return firstShown(lines, final).map(({ breakdown }) => breakdown.$country)
  }
  const five = (most: number) =>
    Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((name, i) => [name, repeat(3, `${most - i}/2`)]))

  it('starts with the parts that have enough, four at most', () => {
    expect(shown({ IN: repeat(3, '900/9'), PT: repeat(3, '20/9'), US: repeat(3, '300/9') })).toEqual(['IN', 'US'])
    expect(shown(five(900))).toEqual(['A', 'B', 'C', 'D'])
  })

  // With none ticked there would be no line at all.
  it('starts with the largest where none has enough', () => {
    expect(shown(five(50))).toEqual(['A', 'B', 'C', 'D'])
  })

  // PT has a single day with a rate, which is a dot and no line.
  it('leaves out those with too few for a line, unless all have', () => {
    expect(shown({ IN: repeat(3, '50/9'), PT: '40/9 3/1 3/1', US: repeat(3, '20/9') })).toEqual(['IN', 'US'])
    expect(shown({ PT: '40/9 3/1 3/1', US: repeat(3, '4/1') })).toEqual(['PT', 'US'])
  })
})

describe('what makes a bucket final while none is', () => {
  const ways = (first: string, count: number, limit: number) => {
    const starts = daysFrom(first, count)
    const overTime = overTimeFrom(repeat(count, '500/50+'), starts, { counted: upToNow(starts[0]), limit })
    const { seconds, range } = waysToFinal(overTime, DAY, 'UTC')
    return [seconds, range?.label]
  }

  it.each([
    ['a day to convert, or longer dates', '2026-12-28', 4, 7 * 24, [86_400, 'Last 30 days']],
    ['an hour, where the first day ended less than a day ago', '2026-12-30', 2, 7 * 24, [3_600, 'Last 30 days']],
    ['only longer dates, where the first day goes on', '2026-12-31', 1, 7 * 24, [undefined, 'Last 30 days']],
    ['three months, where a month is too short', '2026-12-25', 7, 30 * 24, [86_400, 'Last 3 months']],
    ['only less time, where three months are too short', '2026-12-25', 7, 120 * 24, [86_400, undefined]],
  ])('is %s', (_, first, count, limit, want) => {
    expect(ways(first, count, limit)).toEqual(want)
  })

  it('is nothing where one is', () => {
    const overTime = overTimeFrom('500/50 500/50', daysFrom('2026-12-01', 2))
    expect(waysToFinal(overTime, DAY, 'UTC')).toEqual({})
  })
})

describe('where the rate likely is', () => {
  const band = (buckets: string) => {
    const { lines, final } = overTimeFrom(buckets, daysFrom('2026-12-01', buckets.split(' ').length))
    return likelyBand(lines[0], final)
  }

  it('is said of a line with few people, for the days that have a rate', () => {
    const ranges = band('60/18 50/15 9/3 60/18+')
    expect(ranges).toHaveLength(4)
    expect(ranges?.[0]?.low).toBeCloseTo(0.199, 3)
    expect(ranges?.[0]?.high).toBeCloseTo(0.425, 3)
    expect(ranges?.[2]).toBeUndefined()
    expect(ranges?.[3]).toEqual(ranges?.[0])
  })

  it.each([
    ['of one with many', '600/18 500/15 600/18'],
    // A band of one day has no width.
    ['where no two days in a row have a rate', '60/18 9/3 60/18'],
    ['while no day is final', '60/18+ 50/15+'],
  ])('isn’t %s', (_, buckets) => {
    expect(band(buckets)).toBeUndefined()
  })
})

describe('against an earlier period', () => {
  const pair = (now: string, before: string, limits: [number, number] = [168, 168]) => {
    const [later, earlier] = [
      overTimeFrom(now, daysFrom('2026-12-10', now.split(' ').length), { limit: limits[0] }),
      overTimeFrom(before, daysFrom('2026-11-20', before.split(' ').length), { limit: limits[1] }),
    ]
    return compareRates(later, earlier, DAY)
  }

  it('holds the days that are final against the first ones of the earlier period', () => {
    const compared = pair('100/30 100/30 100/5+ 100/1+', '100/20 100/22 100/90 100/90')
    expect(compared).toMatchObject({ values: [0.2, 0.22, Number.NaN, Number.NaN], was: 0.21, is: 0.3 })
  })

  // The headline above the chart is of them all.
  it('takes all its final days, and all of an earlier period that has fewer', () => {
    const compared = pair('100/30 100/30 100/90', '100/20 100/22')
    expect(compared).toMatchObject({ values: [0.2, 0.22, Number.NaN], was: 0.21, is: 0.5 })
  })

  it('judges the last whole weeks of each, also where one has more', () => {
    const week = (rate: number) => repeat(7, `1000/${rate}`)
    const [steady, fell] = [`${week(300)} ${week(300)}`, `${week(300)} ${week(200)} ${week(200)}`]
    expect(pair(fell, steady)).toMatchObject({ is: 7 / 30, was: 0.3, word: 'real' })
  })

  it('says whether it is likely real, from two weeks on', () => {
    const [low, high] = ['1000/200 1000/210', '1000/300 1000/310'].map(two => Array(7).fill(two).join(' '))
    expect(pair(high, low)?.word).toBe('real')
    expect(pair(low, high)?.word).toBe('real')
    expect(pair(low, low)?.word).toBe('chance')
    expect(pair('100/30 100/30', '100/20 100/20')?.word).toBeUndefined()
  })

  // They still come to something together.
  it('has no line but a figure where too few started on any day', () => {
    expect(pair('100/30 100/30', '9/3 9/3')).toEqual({
      values: [Number.NaN, Number.NaN],
      was: 1 / 3,
      is: 0.3,
      word: undefined,
    })
  })

  it.each([
    ['no day is final', '100/30+', '100/20', undefined],
    ['nobody started in the earlier period', '100/30', '-', undefined],
    // With another limit it is another question.
    ['people had another time to convert', '100/30', '100/20', [168, 24] as [number, number]],
  ])('is nothing where %s', (_, now, before, limits) => {
    expect(pair(now, before, limits)).toBeUndefined()
  })
})

describe('its trend', () => {
  // `rate` is in percent, of the 1,000 who start in a bucket.
  const rising = (count: number, rate: (i: number) => number, open = 0) =>
    [...Array(count).keys()].map(i => `1000/${Math.round(10 * rate(i))}${i >= count - open ? '+' : ''}`).join(' ')
  const trendOf = (overTime: OverTime) => rateTrend(overTime, overTime.lines[0], DAY)

  it('goes by whole weeks, from the last final day back, where a day shares its buyers with the next', () => {
    // 85 final days are 12 weeks and one day, which is left out.
    const starts = daysFrom('2026-09-01', 92)
    const trend = trendOf(
      overTimeFrom(
        rising(92, i => 20 + i / 10, 7),
        starts,
      ),
    )
    expect(trend?.from).toEqual(starts[1 + 3])
    expect(trend?.to).toEqual(starts[1 + 11 * 7 + 3])
    expect(trend?.clear).toBe(true)
    expect(trend?.start).toBeCloseTo(0.204, 3)
    expect(trend?.end).toBeCloseTo(0.281, 3)
    // In a week it gains 0.7 of some 24 percent.
    expect(trend?.growth).toBeCloseTo((0.281 / 0.204) ** (1 / 11) - 1, 3)
  })

  it('bridges a week that nobody started in', () => {
    const buckets = rising(84, i => 20 + i / 10).split(' ')
    buckets.fill('-', 35, 42)
    expect(trendOf(overTimeFrom(buckets.join(' '), daysFrom('2026-09-01', 84)))?.clear).toBe(true)
  })

  it('goes by the day with a day to convert, as other charts do', () => {
    const starts = daysFrom('2026-12-01', 20)
    const trend = trendOf(
      overTimeFrom(
        rising(20, i => 20 + i),
        starts,
        { limit: 24 },
      ),
    )
    expect(trend).toMatchObject({ from: starts[0], to: starts[19], clear: true })
  })

  it('goes by as many weeks as the limit has', () => {
    const starts = daysFrom('2026-01-01', 300)
    const trend = trendOf(
      overTimeFrom(
        rising(300, i => 20 + i / 20),
        starts,
        { limit: 30 * 24 },
      ),
    )
    // Eight stretches of five weeks.
    expect(trend?.from).toEqual(starts[300 - 8 * 35 + 17])
    expect(trend?.growth).toBeCloseTo(((trend?.end ?? 0) / (trend?.start ?? 1)) ** (1 / 35) - 1, 3)
  })

  it.each<[string, number, Granularity, number, string | null]>([
    ['an hour', 1, HOUR, 400, 'Only by day, week or month'],
    ['a day', 24, DAY, 13, 'Needs 14 final days'],
    ['a day', 24, DAY, 14, null],
    ['7 days', 168, DAY, 55, 'Needs 56 final days'],
    ['7 days', 168, DAY, 56, null],
    ['30 days', 720, DAY, 279, 'Needs 280 final days'],
    ['7 days', 168, WEEK, 7, 'Needs 8 final weeks'],
    ['7 days', 168, WEEK, 8, null],
    ['30 days', 720, WEEK, 39, 'Needs 40 final weeks'],
    ['7 days', 168, MONTH, 7, 'Needs 8 final months'],
    ['60 days', 1440, MONTH, 16, null],
  ])('says what it needs with %s to convert (%i h, by %i, %i final)', (_, limit, granularity, final, reason) => {
    expect(rateTrendBlocked({ limitMs: limit * HOUR_MS, granularity, final })).toBe(reason)
  })

  it('may be drawn as far as anyone knows before there is an answer, as in the editor of a dashboard', () => {
    const limitMs = 24 * HOUR_MS
    expect(rateTrendBlocked({ limitMs, granularity: DAY })).toBeNull()
    expect(rateTrendNeeds(DAY, limitMs)).toBe('Needs 14 final days')
    expect(rateTrendBlocked({ limitMs, granularity: HOUR })).toBe(rateTrendNeeds(HOUR, limitMs))
  })

  it('is nothing with too few days for it', () => {
    expect(
      trendOf(
        overTimeFrom(
          rising(62, i => 20 + i, 7),
          daysFrom('2026-10-01', 62),
        ),
      ),
    ).toBeUndefined()
  })
})
