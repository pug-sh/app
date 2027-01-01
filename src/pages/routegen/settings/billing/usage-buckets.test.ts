import { describe, expect, it } from 'vitest'
import { inZone } from '@/test/timezone'
import { bucketsUpTo, monthAt, openBuckets, sumInto, type UsageBucket } from './usage-buckets'

const span = (from: string, to: string): UsageBucket => ({ from: new Date(from), to: new Date(to) })
const iso = (day: Date) => day.toISOString().slice(0, 10)
const starts = (buckets: readonly UsageBucket[]) => buckets.map(({ from }) => iso(from))

// PeriodFor in the server's core/usage: the period at that moment of an org whose periods begin on that day of the month.
const serverPeriod = (now: Date, anchor: number): UsageBucket => {
  const begins = (month: number) => {
    const days = new Date(Date.UTC(now.getUTCFullYear(), month + 1, 0)).getUTCDate()
    return new Date(Date.UTC(now.getUTCFullYear(), month, Math.min(anchor, days)))
  }
  const month = now.getUTCMonth()
  const first = now < begins(month) ? month - 1 : month
  return { from: begins(first), to: begins(first + 1) }
}

describe('bucketsUpTo', () => {
  it('goes back a month at a time from the running one, each up to the next', () => {
    const buckets = bucketsUpTo(span('2026-12-17', '2027-01-17'), 4)
    expect(buckets).toEqual([
      span('2026-09-17', '2026-10-17'),
      span('2026-10-17', '2026-11-17'),
      span('2026-11-17', '2026-12-17'),
      span('2026-12-17', '2027-01-17'),
    ])
  })

  // February has no 29th to 31st in most years, so its start can't tell which of them the others begin on.
  it.each([
    ['2027-02-28', '2027-03-28', '2027-01-28'],
    ['2027-02-28', '2027-03-29', '2027-01-29'],
    ['2027-02-28', '2027-03-30', '2027-01-30'],
    ['2027-02-28', '2027-03-31', '2027-01-31'],
    ['2027-04-30', '2027-05-30', '2027-03-30'],
    ['2027-04-30', '2027-05-31', '2027-03-31'],
    ['2027-01-31', '2027-02-28', '2026-12-31'],
  ])('knows from a period from %s to %s that the one before began on %s', (from, to, before) => {
    expect(starts(bucketsUpTo(span(from, to), 2))).toEqual([before, from])
  })

  it('gives the periods that the server had, whatever day they begin on', () => {
    const wrong: string[] = []
    for (let anchor = 1; anchor <= 31; anchor++) {
      // Four years, a leap year among them.
      for (let month = 0; month < 48; month++) {
        const running = serverPeriod(new Date(Date.UTC(2026, month, 15)), anchor)
        const buckets = bucketsUpTo(running, 12)
        if (buckets.length !== 12) wrong.push(`${anchor}: ${buckets.length} up to ${iso(running.to)}`)
        for (const { from, to } of buckets) {
          const then = serverPeriod(new Date((from.getTime() + to.getTime()) / 2), anchor)
          if (iso(then.from) !== iso(from) || iso(then.to) !== iso(to)) wrong.push(`${anchor}: ${iso(from)} ${iso(to)}`)
        }
      }
    }
    expect(wrong).toEqual([])
  })

  // A late payment pushes a period's end out. With these 69 days, eleven months more would be 404.
  it('leaves out the oldest where they would go past the days that are kept', () => {
    const buckets = bucketsUpTo(span('2026-11-17', '2027-01-25'), 12)
    expect(buckets).toHaveLength(11)
    expect(buckets[0]).toEqual(span('2026-01-17', '2026-02-17'))
    expect(buckets.at(-1)).toEqual(span('2026-11-17', '2027-01-25'))
  })

  it('keeps the running one however long it is', () => {
    const running = span('2026-01-01', '2027-01-30')
    expect(bucketsUpTo(running, 12)).toEqual([running])
  })
})

describe('monthAt', () => {
  // Local day parts would be a month off for part of its first or its last day.
  it.each(['America/Los_Angeles', 'Asia/Kolkata'])('is the month in UTC, also in %s', zone => {
    inZone(zone, () => {
      expect(monthAt(new Date('2027-01-01T02:00:00Z'))).toEqual(span('2027-01-01', '2027-02-01'))
      expect(monthAt(new Date('2026-12-31T22:00:00Z'))).toEqual(span('2026-12-01', '2027-01-01'))
    })
  })
})

describe('sumInto', () => {
  const buckets = [span('2026-10-17', '2026-11-17'), span('2026-11-17', '2026-12-17'), span('2026-12-17', '2027-01-17')]
  const day = (date: string, values: number[], pending = false) => ({ date: new Date(date), values, pending })
  const LONG_AGO = Date.parse('2026-01-01')

  it('adds up the days of each, series by series', () => {
    const days = [
      day('2026-10-17', [1, 10]),
      day('2026-11-16', [2, 20]),
      day('2026-11-17', [4, 40]),
      day('2027-01-16', [8, 80]),
    ]
    expect(sumInto(buckets, days, LONG_AGO)).toEqual([
      { date: buckets[0].from, values: [3, 30], pending: false },
      { date: buckets[1].from, values: [4, 40], pending: false },
      { date: buckets[2].from, values: [8, 80], pending: false },
    ])
  })

  it('has no number for one that was over before anything was counted', () => {
    const days = [day('2026-10-17', [0]), day('2026-11-17', [0]), day('2026-11-30', [5]), day('2026-12-17', [7])]
    const pendingSince = (first: string) => sumInto(buckets, days, Date.parse(first)).map(({ pending }) => pending)
    expect(pendingSince('2026-11-30')).toEqual([true, false, false])
    // Its last day is the one before.
    expect(pendingSince('2026-11-17')).toEqual([true, false, false])
    expect(pendingSince('2026-11-16')).toEqual([false, false, false])
  })

  it('has no number for one the meter has not reached, and the counted days of the one it is in', () => {
    const days = [
      day('2026-10-17', [3]),
      day('2026-11-17', [5]),
      day('2026-11-18', [0], true),
      day('2026-12-17', [0], true),
    ]
    expect(sumInto(buckets, days, LONG_AGO).map(({ values, pending }) => [values[0], pending])).toEqual([
      [3, false],
      [5, false],
      [0, true],
    ])
  })
})

describe('openBuckets', () => {
  const buckets = [span('2026-10-17', '2026-11-17'), span('2026-11-17', '2026-12-17'), span('2026-12-17', '2027-01-17')]

  it('starts with the one the meter last ran in, which ends where the next begins', () => {
    const meteredAt = new Date('2027-01-12T14:08:00Z')
    const open = openBuckets(buckets, meteredAt)
    expect(open?.from).toBe(2)
    expect(open?.to).toEqual(meteredAt)
    expect(open?.dates).toEqual(buckets.map(({ from }) => from))
    expect(open?.endOf(2)).toEqual(buckets[2].to)
  })

  it('has every one that a stopped meter did not finish', () => {
    const open = openBuckets(buckets, new Date('2026-12-01T00:00:00Z'))
    expect(open?.from).toBe(1)
    expect(open?.endOf(1)).toEqual(buckets[1].to)
  })

  it('has none once the meter is past them all', () => {
    expect(openBuckets(buckets, new Date('2027-01-17T00:00:00Z'))).toBeUndefined()
  })
})
