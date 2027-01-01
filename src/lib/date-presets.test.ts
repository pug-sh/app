import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { inZone } from '@/test/timezone'
import {
  DASHBOARD_TIME_RANGE_PRESETS,
  defaultRange,
  fmtChipRange,
  inBrowserDays,
  pickedRangeIn,
  presetRangeAt,
  refreshTimeRange,
  resolveDashboardTimeRangePreset,
  runsToNow,
  TIME_RANGE_PRESETS,
} from './date-presets'
import { clampRange, GRANULARITY_MAX_RANGE_MS, MAX_SUPPORTED_RANGE_MS } from './granularity'

// lastNMonths is module-private, so these go through the preset list.
const resolvePreset = (label: string) => {
  const preset = TIME_RANGE_PRESETS.find(item => item.label === label)
  if (!preset) throw new Error(`no preset labelled '${label}'`)
  return preset.resolve()
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const at = (year: number, month: number, day: number, h = 0, m = 0, s = 0, ms = 0) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(year, month, day, h, m, s, ms))
}

describe('lastNMonths', () => {
  // setMonth on a 31st overflows into the next month; without setDate(0) "Last 3 months" loses one.
  it('corrects the month-end overflow back into the shorter month', () => {
    at(2024, 4, 31, 12, 0, 0)
    expect(resolvePreset('Last 3 months').from).toEqual(new Date(2024, 2, 1))
  })

  it('lands on Feb 29 before the +1 in a leap year, and Feb 28 outside one', () => {
    at(2024, 4, 31, 12, 0, 0)
    expect(resolvePreset('Last 3 months').from).toEqual(new Date(2024, 2, 1))

    at(2023, 4, 31, 12, 0, 0)
    expect(resolvePreset('Last 3 months').from).toEqual(new Date(2023, 2, 1))
  })

  it('rolls across the year boundary', () => {
    at(2025, 11, 31, 12, 0, 0)
    expect(resolvePreset('Last 12 months').from).toEqual(new Date(2025, 0, 1))
  })

  it('starts the day after the anchor so the window spans exactly n months of buckets', () => {
    at(2026, 6, 20, 15, 30, 0)
    expect(resolvePreset('Last 3 months').from).toEqual(new Date(2026, 3, 21))
  })

  // Without the +1, "Last 12 months" exceeds the backend's 365-day cap for Day granularity.
  it('keeps "Last 12 months" inside the backend cap for Day granularity', () => {
    at(2026, 6, 20, 15, 30, 0)
    const range = resolvePreset('Last 12 months')
    expect(range.from).toEqual(new Date(2025, 6, 21))
    expect(range.to.getTime() - range.from.getTime()).toBeLessThanOrEqual(GRANULARITY_MAX_RANGE_MS[Granularity.DAY])
  })

  it('starts at midnight regardless of the current time of day', () => {
    at(2026, 6, 20, 23, 47, 13, 500)
    const range = resolvePreset('Last 6 months')
    expect(range.from).toEqual(new Date(2026, 0, 21))
    expect(range.to).toEqual(new Date(2026, 6, 20, 23, 47))
  })
})

const HOUR_MS = 60 * 60 * 1000

// Cairo set its clocks back at midnight on October 30, 2026, so the hour before came twice.
it('counts a day to its very end, where its last hour comes twice', () => {
  inZone('Africa/Cairo', () => {
    at(2026, 9, 30, 15)
    const { from, to } = resolvePreset('Yesterday')
    expect([from, to].map(date => date.toISOString())).toEqual(['2026-10-28T21:00:00.000Z', '2026-10-29T21:59:59.999Z'])
  })
})

// setHours counted wall-clock hours, so the preset queried a window its own label disagreed with.
describe('lastNHours', () => {
  it('spans 24 elapsed hours across the fall-back transition', () => {
    inZone('America/Los_Angeles', () => {
      at(2025, 10, 2, 10)
      const range = resolvePreset('Last 24 hours')
      expect(range.to.getTime() - range.from.getTime()).toBe(24 * HOUR_MS)
    })
  })

  it('spans 24 elapsed hours across the spring-forward transition', () => {
    inZone('America/Los_Angeles', () => {
      at(2025, 2, 9, 11)
      const range = resolvePreset('Last 24 hours')
      expect(range.to.getTime() - range.from.getTime()).toBe(24 * HOUR_MS)
    })
  })
})

const pick = (label: string) => ({ ...resolvePreset(label), label })

describe('refreshTimeRange', () => {
  it('re-resolves a labelled preset against the current clock', () => {
    at(2026, 7, 19, 10)
    const picked = pick('Last 24 hours')

    at(2026, 7, 19, 14)
    expect(refreshTimeRange(picked)).toEqual({
      from: new Date(2026, 7, 18, 14),
      to: new Date(2026, 7, 19, 14),
      label: 'Last 24 hours',
    })
  })

  it('leaves an unset range alone', () => {
    at(2026, 7, 19, 14)
    expect(refreshTimeRange(undefined)).toBeUndefined()
  })

  it('leaves a hand-picked range alone', () => {
    at(2026, 7, 19, 14)
    const custom = { from: new Date(2026, 6, 1), to: new Date(2026, 6, 8) }
    expect(refreshTimeRange(custom)).toBe(custom)
  })

  it('leaves a label no preset claims alone', () => {
    at(2026, 7, 19, 14)
    const renamed = { ...pick('Last 24 hours'), label: 'Past day' }
    expect(refreshTimeRange(renamed)).toBe(renamed)
  })

  it('floors a live preset to the minute by default', () => {
    at(2026, 7, 19, 10)
    const picked = pick('Last 7 days')

    at(2026, 7, 19, 14, 37, 42, 123)
    expect(refreshTimeRange(picked)?.to).toEqual(new Date(2026, 7, 19, 14, 37))
  })

  // The events lists read the activity API, whose queries skip the query cache, so a floored end would only hold
  // back the newest minute.
  it('ends a live preset at the exact time when asked to', () => {
    at(2026, 7, 19, 10)
    const picked = pick('Last 7 days')

    at(2026, 7, 19, 14, 37, 42, 123)
    expect(refreshTimeRange(picked, { exactEnd: true })).toEqual({
      from: new Date(2026, 7, 12),
      to: new Date(2026, 7, 19, 14, 37, 42, 123),
      label: 'Last 7 days',
    })
  })

  // Half a minute into the day, Yesterday ended less than a minute ago, yet its end is not now.
  it('leaves a closed preset ending at its own day when asked for the exact end', () => {
    at(2026, 7, 19, 0, 0, 30)
    const picked = pick('Yesterday')
    expect(refreshTimeRange(picked, { exactEnd: true })?.to).toEqual(new Date(2026, 7, 18, 23, 59, 59, 999))
  })

  // Last 24 hours starts 24 hours before its end, so the exact end moves its start too.
  it('keeps a rolling preset its whole length when asked for the exact end', () => {
    at(2026, 7, 19, 10)
    const picked = pick('Last 24 hours')

    at(2026, 7, 19, 14, 37, 42, 123)
    expect(refreshTimeRange(picked, { exactEnd: true })).toEqual({
      from: new Date(2026, 7, 18, 14, 37, 42, 123),
      to: new Date(2026, 7, 19, 14, 37, 42, 123),
      label: 'Last 24 hours',
    })
  })

  // Midnight passes between two reads of the clock: Date.now reads 23:59:59.999, a later read the next day. Resolved
  // from either reading, Yesterday is a whole day that has ended, never one running into the 20th.
  it('keeps a closed preset closed when midnight passes during the refresh', () => {
    at(2026, 7, 19, 10)
    const picked = pick('Yesterday')

    at(2026, 7, 20, 0, 0, 0, 1)
    vi.spyOn(Date, 'now').mockReturnValueOnce(new Date(2026, 7, 19, 23, 59, 59, 999).getTime())
    expect([new Date(2026, 7, 18, 23, 59, 59, 999), new Date(2026, 7, 19, 23, 59, 59, 999)]).toContainEqual(
      refreshTimeRange(picked, { exactEnd: true })?.to,
    )
  })

  // The label is refreshTimeRange's only handle; without it the events page re-queries its load window.
  it('re-resolves the events page default', () => {
    at(2026, 7, 19, 10)
    const initial = defaultRange()

    at(2026, 7, 19, 14)
    expect(refreshTimeRange(initial)?.to).toEqual(new Date(2026, 7, 19, 14))
  })
})

describe('defaultRange', () => {
  // 'This month' resolved to a few hours on the 1st, so the events page had nothing to load more of.
  it('does not shrink on the 1st of the month', () => {
    at(2026, 10, 1, 0, 42)
    expect(defaultRange().from).toEqual(new Date(2026, 9, 2))
  })
})

// A live window once ended at the request's millisecond, so no two loads sent the same query and the
// server's 60 s query cache never answered one.
describe('minute floor', () => {
  it('ends Last 24 hours at the start of the minute, 24 hours after its start', () => {
    at(2026, 7, 19, 14, 37, 42, 123)
    expect(resolvePreset('Last 24 hours')).toEqual({
      from: new Date(2026, 7, 18, 14, 37),
      to: new Date(2026, 7, 19, 14, 37),
    })
  })

  it('ends day and calendar presets at the start of the minute, keeping their start', () => {
    at(2026, 7, 19, 9, 15, 42)
    expect(resolvePreset('Today')).toEqual({ from: new Date(2026, 7, 19), to: new Date(2026, 7, 19, 9, 15) })

    at(2026, 7, 19, 14, 37, 42, 123)
    const to = new Date(2026, 7, 19, 14, 37)
    expect(resolvePreset('Last 7 days')).toEqual({ from: new Date(2026, 7, 12), to })
    expect(resolvePreset('This week')).toEqual({ from: new Date(2026, 7, 17), to })
    expect(resolvePreset('This month')).toEqual({ from: new Date(2026, 7, 1), to })
    expect(resolvePreset('This year')).toEqual({ from: new Date(2026, 0, 1), to })
  })

  it('floors the dashboard presets too', () => {
    at(2026, 7, 19, 14, 37, 42, 123)
    expect(resolveDashboardTimeRangePreset(TimeRangePreset.LAST_1_HOUR)).toEqual({
      from: new Date(2026, 7, 19, 13, 37),
      to: new Date(2026, 7, 19, 14, 37),
      label: 'Last hour',
    })
  })

  it('resolves the same window throughout a minute', () => {
    const resolveAll = () => [
      resolvePreset('Last 30 days'),
      resolvePreset('Last 24 hours'),
      resolveDashboardTimeRangePreset(TimeRangePreset.LAST_7_DAYS),
    ]
    at(2026, 7, 19, 14, 37, 5)
    const early = resolveAll()

    at(2026, 7, 19, 14, 37, 55)
    expect(resolveAll()).toEqual(early)
  })

  // There the floor lands on the period's own start: an empty window, which validation refuses.
  it('ends at the exact time in the first minute of a period', () => {
    at(2026, 7, 19, 0, 0, 30, 500)
    expect(resolvePreset('Today')).toEqual({ from: new Date(2026, 7, 19), to: new Date(2026, 7, 19, 0, 0, 30, 500) })

    at(2026, 7, 17, 0, 0, 45)
    expect(resolvePreset('This week')).toEqual({ from: new Date(2026, 7, 17), to: new Date(2026, 7, 17, 0, 0, 45) })

    at(2026, 7, 1, 0, 0, 20)
    expect(resolvePreset('This month')).toEqual({ from: new Date(2026, 7, 1), to: new Date(2026, 7, 1, 0, 0, 20) })

    at(2026, 0, 1, 0, 0, 10)
    expect(resolvePreset('This year')).toEqual({ from: new Date(2026, 0, 1), to: new Date(2026, 0, 1, 0, 0, 10) })
  })

  it('leaves a closed preset ending at the end of its day', () => {
    at(2026, 7, 19, 14, 37, 42)
    expect(resolvePreset('Yesterday')).toEqual({
      from: new Date(2026, 7, 18),
      to: new Date(2026, 7, 18, 23, 59, 59, 999),
    })
  })

  it('keeps a time already on the minute', () => {
    at(2026, 7, 19, 14, 37)
    expect(resolvePreset('Last 24 hours').to).toEqual(new Date(2026, 7, 19, 14, 37))
  })

  // The floor is on the UTC minute. Every zone's offset is whole minutes, so that is the local minute too.
  it('floors to the local minute at an offset of 5:45', () => {
    inZone('Asia/Kathmandu', () => {
      at(2026, 7, 19, 14, 37, 42, 123)
      expect(resolvePreset('Last 24 hours').to).toEqual(new Date(2026, 7, 19, 14, 37))
    })
  })

  it('keeps 24 elapsed hours back from a floored end across the fall-back transition', () => {
    inZone('America/Los_Angeles', () => {
      at(2025, 10, 2, 10, 17, 33, 250)
      const range = resolvePreset('Last 24 hours')
      expect(range.to).toEqual(new Date(2025, 10, 2, 10, 17))
      expect(range.to.getTime() - range.from.getTime()).toBe(24 * HOUR_MS)
    })
  })
})

describe('a range picked in the browser, in the days of a zone', () => {
  const inKolkata = (from: Date, to: Date, label?: string) => {
    const range = pickedRangeIn({ from, to, label }, 'Asia/Kolkata')
    return [range.from, range.to].map(date => date.toISOString())
  }

  it('has the same days, across a change of the clocks on either side', () => {
    inZone('America/New_York', () => {
      // New York sets its clocks back on November 1, 2026.
      expect(inKolkata(new Date(2026, 9, 31), new Date(new Date(2026, 10, 3).getTime() - 1))).toEqual([
        '2026-10-30T18:30:00.000Z',
        '2026-11-02T18:29:59.999Z',
      ])
    })
  })

  it('stays as it is when it is not whole days', () => {
    inZone('America/New_York', () => {
      const [from, to] = [new Date(2026, 11, 1), new Date(2026, 11, 4, 9)]
      expect(inKolkata(from, to)).toEqual([from.toISOString(), to.toISOString()])
      expect(inKolkata(to, new Date(new Date(2026, 11, 6).getTime() - 1))[0]).toBe(to.toISOString())
    })
  })

  // New York's clocks were ahead on the first of these days and aren't on the last, so they take an hour more there.
  it('is never longer than the longest range there is', () => {
    inZone('UTC', () => {
      const tenYears = { from: new Date(2016, 10, 3), to: new Date(new Date(2026, 10, 3).getTime() - 1) }
      expect(clampRange(tenYears)).toBe(tenYears)
      const { from, to } = pickedRangeIn(tenYears, 'America/New_York')
      expect(to.toISOString()).toBe('2026-11-03T04:59:59.999Z')
      expect(to.getTime() - from.getTime()).toBe(MAX_SUPPORTED_RANGE_MS)
    })
  })

  it.each([
    // Half past one in the night of the 15th in Kolkata, and afternoon on the 14th in New York.
    ['Yesterday', '2026-11-14T20:00:40Z', '2026-11-13T18:30:00.000Z', '2026-11-14T18:29:59.999Z'],
    ['Last 7 days', '2026-11-14T20:00:40Z', '2026-11-07T18:30:00.000Z', '2026-11-14T20:00:00.000Z'],
    // The first minute of the 15th there. Up to its start there would be nothing.
    ['Today', '2026-11-14T18:30:40Z', '2026-11-14T18:30:00.000Z', '2026-11-14T18:30:40.000Z'],
  ])('is what its name says there: %s at %s', (label, now, from, to) => {
    inZone('America/New_York', () => {
      vi.useFakeTimers({ now: Date.parse(now) })
      expect(inKolkata(new Date(), new Date(), label)).toEqual([from, to])
    })
  })
})

// Nuuk goes from 23:00 on March 28, 2026 straight to midnight.
describe('a range by its name in a zone, at an hour that the browser’s clocks skip', () => {
  it.each([
    ['Yesterday', '2026-03-28T23:30:00Z', '2026-03-27T00:00:00.000Z', '2026-03-27T23:59:59.999Z'],
    ['Last 7 days', '2026-03-28T23:30:00Z', '2026-03-21T00:00:00.000Z', '2026-03-28T23:30:00.000Z'],
    // The hour is there that day, and was not on the first of the seven.
    ['Last 7 days', '2026-04-04T23:30:00Z', '2026-03-28T00:00:00.000Z', '2026-04-04T23:30:00.000Z'],
  ])('has the zone’s days: %s at %s', (label, now, from, to) => {
    inZone('America/Nuuk', () => {
      const range = presetRangeAt(label, new Date(now), 'UTC')
      expect([range?.from, range?.to].map(date => date?.toISOString())).toEqual([from, to])
    })
  })
})

describe('a range of a zone, in the days of the browser', () => {
  const inLosAngeles = (from: string, to: string) => {
    const range = inBrowserDays({ from: new Date(from), to: new Date(to), label: 'Mine' }, 'Asia/Kolkata')
    return [range.from, range.to].map(date => date.toISOString())
  }

  // Los Angeles sets its clocks back on November 1, 2026.
  it.each([
    [
      'whole days',
      '2026-10-31T18:30:00Z',
      '2026-11-03T18:29:59.999Z',
      '2026-11-01T07:00:00.000Z',
      '2026-11-04T07:59:59.999Z',
    ],
    // Half past one in the night of the 15th there, and noon on the 14th here.
    [
      'days up to now',
      '2026-11-14T18:30:00Z',
      '2026-11-14T20:00:00Z',
      '2026-11-15T08:00:00.000Z',
      '2026-11-16T07:59:59.999Z',
    ],
  ])('has the same days: %s', (_, from, to, first, last) => {
    inZone('America/Los_Angeles', () => {
      expect(inLosAngeles(from, to)).toEqual([first, last])
    })
  })

  it('goes back to the zone’s days when it is picked', () => {
    inZone('America/Los_Angeles', () => {
      const range = { from: new Date('2026-10-31T18:30:00Z'), to: new Date('2026-11-03T18:29:59.999Z') }
      expect(pickedRangeIn(inBrowserDays(range, 'Asia/Kolkata'), 'Asia/Kolkata')).toEqual(range)
    })
  })

  it('stays as it is when it starts within a day', () => {
    inZone('America/Los_Angeles', () => {
      const hours = ['2026-11-13T20:00:00.000Z', '2026-11-14T20:00:00.000Z'] as const
      expect(inLosAngeles(...hours)).toEqual(hours)
    })
  })
})

describe('fmtChipRange', () => {
  const march = (day: number, ...time: number[]) => new Date(2026, 2, day, ...(time as [number]))

  it.each([
    ['part of a day', march(4, 9), march(4, 21, 30), 'Mar 4, 09:00 – 21:30'],
    ['a night', march(4, 21, 30), march(5, 9), 'Mar 4, 21:30 – Mar 5, 09:00'],
    ['a morning from midnight', march(4), march(4, 9), 'Mar 4, 00:00 – 09:00'],
    ['a picked day', march(4), march(4, 23, 59, 59, 999), 'Mar 4 – Mar 4'],
    ['whole days, midnight to midnight', march(4), march(5), 'Mar 4 – Mar 5'],
    ['two days', march(4, 9), march(6, 9), 'Mar 4 – Mar 6'],
  ])('names %s', (_, from, to, label) => {
    at(2026, 2, 10)
    expect(fmtChipRange({ from, to })).toBe(label)
  })

  it.each([
    ['whole days', '2026-11-30T18:30:00Z', '2026-12-28T18:29:59.999Z', 'Dec 1 – Dec 28'],
    ['days up to now', '2026-11-28T18:30:00Z', '2026-12-29T20:34:00Z', 'Nov 29 – Dec 30'],
    ['part of a day', '2026-12-04T03:30:00Z', '2026-12-04T16:00:00Z', 'Dec 4, 09:00 – 21:30'],
    ['the end of last year', '2025-12-30T18:30:00Z', '2026-01-02T18:29:59.999Z', 'Dec 31, 2025 – Jan 2'],
  ])('names %s of a zone, wherever the browser is', (_, from, to, label) => {
    inZone('America/Los_Angeles', () => {
      vi.useFakeTimers({ now: Date.parse('2026-12-30T06:00:00Z'), toFake: ['Date'] })
      expect(fmtChipRange({ from: new Date(from), to: new Date(to) }, 'Asia/Kolkata')).toBe(label)
    })
  })
})

describe('runsToNow', () => {
  it('is true of every preset but the three that end with a day', () => {
    at(2026, 6, 20, 15, 30)
    const over = TIME_RANGE_PRESETS.filter(({ label, resolve }) => !runsToNow({ ...resolve(), label }))
    expect(over.map(({ label }) => label)).toEqual(['Yesterday', 'Last week', 'Last month'])
    expect(DASHBOARD_TIME_RANGE_PRESETS.every(({ resolve }) => runsToNow(resolve()))).toBe(true)
  })

  it('is false of dates, even ones that end now', () => {
    expect(runsToNow({ from: new Date(2026, 6, 20), to: new Date() })).toBe(false)
  })
})
