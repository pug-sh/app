import { afterEach, describe, expect, it, vi } from 'vitest'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { presetRangeAt, TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { rollingLabel } from '@/lib/rolling-range'
import { inZone } from '@/test/timezone'
import { barsOver, firstBar } from './bars'
import cases from './rolling-range-cases.json'

afterEach(() => vi.useRealTimers())

const { HOUR, DAY, WEEK, MONTH } = Granularity
const iso = (date: Date) => date.toISOString().replace('.000Z', 'Z')
const DAYS = { rollingDays: false, dayRanges: [] }

// A copy of internal/core/rollingrange/testdata/cases.json in pug, so that a chart and a link to it cover the same dates.
describe('the bars of a range', () => {
  it.each(cases)('are the server’s in $zone at $now', ({ zone, now, ranges }) => {
    inZone(zone, () => {
      vi.useFakeTimers({ now: Date.parse(now), toFake: ['Date'] })
      const drawn = Object.keys(ranges).map(name => {
        const label = rollingLabel(RollingRange[name as keyof typeof RollingRange])
        const range = TIME_RANGE_PRESETS.find(preset => preset.label === label)!.resolve()
        const start = (insightType: InsightType, picked: Granularity) => {
          const size = barsOver({ insightType, ...DAYS }, picked, range)
          return `${Granularity[size]} ${iso(firstBar(insightType, range, size, zone))}`
        }
        const byBar = Object.entries({ HOUR, DAY, WEEK, MONTH }).map(([picked, size]) => [
          picked,
          start(InsightType.TRENDS, size),
        ])
        const noBars = start(InsightType.HOW_OFTEN, MONTH)
        // The file leaves out what goes without saying: the bars that were picked, from the range's own start.
        const said = byBar.filter(([picked, says]) => says !== `${picked} ${iso(range.from)}`)
        return [
          name,
          {
            from: iso(range.from),
            to: iso(range.to),
            ...Object.fromEntries(said),
            ...(noBars === `DAY ${iso(range.from)}` ? {} : { NO_BARS: noBars }),
          },
        ]
      })
      expect(Object.fromEntries(drawn)).toEqual(ranges)
    })
  })
})

// A visitor's browser has days of its own, and the chart keeps the project's.
it.each(cases)('covers the server’s dates in $zone at $now, seen from elsewhere', ({ zone, now, ranges }) => {
  inZone(zone === 'Asia/Tokyo' ? 'America/Los_Angeles' : 'Asia/Tokyo', () => {
    vi.useFakeTimers({ now: Date.parse(now), toFake: ['Date'] })
    const seen = Object.keys(ranges).map(name => {
      const { from, to } = presetRangeAt(
        rollingLabel(RollingRange[name as keyof typeof RollingRange])!,
        new Date(),
        zone,
      )!
      return [name, { from: from.getTime(), to: to.getTime() }]
    })
    // The server reads the clock by the minute, so what runs up to now can end within one of it here.
    const near = (date: string) =>
      expect.toSatisfy((ms: number) => ms >= Date.parse(date) && ms < Date.parse(date) + 60_000)
    const dates = Object.entries(ranges).map(([name, { from, to }]) => [name, { from: near(from), to: near(to) }])
    expect(Object.fromEntries(seen)).toEqual(Object.fromEntries(dates))
  })
})

const range = (days: number) => ({ from: new Date(0), to: new Date(days * 86_400_000) })

// The server takes nothing shorter: from one hour to the next, almost everybody is gone.
it('are days at least for New and lost', () => {
  const people = { insightType: InsightType.NEW_AND_LOST, ...DAYS }
  expect([HOUR, DAY, WEEK, MONTH].map(size => barsOver(people, size, range(10)))).toEqual([DAY, DAY, WEEK, MONTH])
  expect(barsOver(people, HOUR, range(400))).toBe(WEEK)
})

describe('the rows of a retention', () => {
  const retention = { insightType: InsightType.RETENTION, ...DAYS }

  it('are days where its columns are 24-hour days', () => {
    const rolling = { ...retention, rollingDays: true }
    expect(barsOver(rolling, WEEK, range(30))).toBe(DAY)
    expect(barsOver(rolling, HOUR, range(5))).toBe(DAY)
    // No room for a day each, so the page has to say why there is no chart.
    expect(barsOver(rolling, DAY, range(400))).toBe(WEEK)
  })

  it('are the ones picked where the columns go with them', () => {
    expect(barsOver(retention, WEEK, range(30))).toBe(WEEK)
    const ranges = { ...retention, rollingDays: true, dayRanges: [{ firstDay: 1, lastDay: 7 }] }
    expect(barsOver(ranges, WEEK, range(30))).toBe(WEEK)
    expect(barsOver(ranges, HOUR, range(5))).toBe(DAY)
  })
})
