import { shuffler, sum } from 'd3-array'
import { describe, expect, it } from 'vitest'
import { type Group, groupsDiffer, periodsDiffer } from './real-or-chance'

const group = (did: number, people: number, isRest = false): Group => ({ did, people, isRest })

describe('groupsDiffer', () => {
  it('tells the one that is off from those that are like the rest', () => {
    const groups = [group(63, 420), group(91, 380), group(70, 300), group(58, 250), group(30, 120), group(20, 90)]
    expect(groupsDiffer(groups)).toEqual(['real', 'chance', 'chance', 'chance', 'chance', 'chance'])
  })

  // Chances worked out with fractions: 0.017 and 0.028, against a line of 0.025 for two groups. The usual shortcut, a
  // normal curve, has 0.019 for the second.
  it('draws its line where the exact chances say', () => {
    expect(groupsDiffer([group(15, 100), group(30, 100)])).toEqual(['real', 'real'])
    expect(groupsDiffer([group(16, 100), group(30, 100)])).toEqual(['chance', 'chance'])
    expect(groupsDiffer([group(85, 100), group(70, 100)])).toEqual(['real', 'real'])
    expect(groupsDiffer([group(84, 100), group(70, 100)])).toEqual(['chance', 'chance'])
  })

  it('gets stricter with every further group', () => {
    const beside = (count: number) => {
      const others = Array.from({ length: count }, () => group(300 / count, 1000 / count))
      return groupsDiffer([group(17, 100), ...others])[0]
    }
    expect([1, 2, 5].map(beside)).toEqual(['real', 'real', 'real'])
    expect([10, 20].map(beside)).toEqual(['chance', 'chance'])
  })

  it('gets stricter with every further number the same groups are held against', () => {
    const groups = [group(17, 100), group(300, 1000)]
    expect(groupsDiffer(groups, 3)[0]).toBe('real')
    expect(groupsDiffer(groups, 4)[0]).toBe('chance')
  })

  it('never calls a handful of people real', () => {
    expect(groupsDiffer([group(4, 4), group(50, 1000)])).toEqual(['chance', 'chance'])
  })

  // A chance of 0.024, against a line of 0.025 for two groups. It would be 0.017 with the rest as a third.
  it('counts the rest among the others, without a word for it', () => {
    expect(groupsDiffer([group(19, 100), group(30, 100)])).toEqual(['chance', 'chance'])
    expect(groupsDiffer([group(19, 100), group(30, 100), group(270, 900, true)])).toEqual(['real', 'chance', undefined])
  })

  it('says nothing where there is nothing to compare', () => {
    expect(groupsDiffer([])).toEqual([])
    expect(groupsDiffer([group(30, 100)])).toEqual([undefined])
    expect(groupsDiffer([group(0, 100), group(0, 200)])).toEqual([undefined, undefined])
    expect(groupsDiffer([group(100, 100), group(200, 200)])).toEqual([undefined, undefined])
    // Nor is the line any stricter for a group that nobody is in.
    expect(groupsDiffer([group(15, 100), group(30, 100), group(0, 0)])).toEqual(['real', 'real', undefined])
  })

  it('works with millions of people', () => {
    expect(groupsDiffer([group(100_900, 1_000_000), group(200_000, 2_000_000)])).toEqual(['real', 'real'])
    expect(groupsDiffer([group(100_300, 1_000_000), group(200_000, 2_000_000)])).toEqual(['chance', 'chance'])
    expect(groupsDiffer([group(100_000, 1_000_000), group(900_000, 1_000_000)])).toEqual(['real', 'real'])
  })
})

// Each week as seven days alike.
const days = (...weeks: number[]) => weeks.flatMap(value => Array.from({ length: 7 }, () => value))

describe('periodsDiffer', () => {
  // Student's t at 1 in 50: 6.965 for two weeks against two, 3.143 for four against four.
  it('draws its line by how many weeks there are', () => {
    expect(periodsDiffer(days(108.9, 110.9), days(99, 101), true)).toBe('real')
    expect(periodsDiffer(days(108.8, 110.8), days(99, 101), true)).toBe('chance')
    expect(periodsDiffer(days(101.6, 103.6, 101.6, 103.6), days(99, 101, 99, 101), true)).toBe('real')
    expect(periodsDiffer(days(101.5, 103.5, 101.5, 103.5), days(99, 101, 99, 101), true)).toBe('chance')
  })

  // For 1.47 degrees of freedom the line is at 11.65, a difference of 13.03 here.
  it("is stricter where one period's weeks vary more than the other's", () => {
    expect(periodsDiffer(days(108, 110), days(100, 100), true)).toBe('chance')
    expect(periodsDiffer(days(112.6, 113.6), days(99, 101), true)).toBe('real')
    expect(periodsDiffer(days(112.4, 113.4), days(99, 101), true)).toBe('chance')
  })

  it('needs two whole weeks of each', () => {
    expect(periodsDiffer(days(70, 70), days(100, 100), false)).toBe('real')
    expect(periodsDiffer(days(70, 70).slice(1), days(100, 100), false)).toBeUndefined()
    expect(periodsDiffer(days(70, 70), days(100, 100).slice(1), false)).toBeUndefined()
  })

  it('leaves the days before the last whole weeks out', () => {
    const before = days(100, 102, 98)
    expect(periodsDiffer([...days(70, 71, 69)], [5000, 0, 5000, 0, 5000, 0, ...before], false)).toBe('real')
  })

  it("doesn't take a weekday for a change", () => {
    const week = [100, 100, 100, 100, 100, 10, 10]
    // The later period starts on another weekday.
    const from = (weekday: number, times = 1) =>
      Array.from({ length: 14 }, (_, i) => times * week[(weekday + i) % 7] + (i < 7 ? 1 : 0))
    expect(periodsDiffer(from(4), from(0), true)).toBe('chance')
    expect(periodsDiffer(from(4, 0.7), from(0), false)).toBe('real')
  })

  it("doesn't call a month without the last one's sale a fall", () => {
    const steady = [100, 103, 98, 101]
    expect(periodsDiffer(days(...steady), days(99, 102, 240, 100), false)).toBe('chance')
    expect(periodsDiffer(days(...steady.map(value => 0.6 * value)), days(99, 102, 100, 100), false)).toBe('real')
  })

  it('calls a few days with anything chance, however far apart the weeks are', () => {
    const daily = (every: number) => Array.from({ length: 28 }, (_, i) => (i % 7 < every ? 10 : 0))
    expect(periodsDiffer(daily(2), daily(0), true)).toBe('chance')
    expect(periodsDiffer(daily(3), daily(0), true)).toBe('real')
  })

  it('leaves out days without a value, and says nothing about a week without any', () => {
    const now = days(70, 71)
    now[3] = Number.NaN
    expect(periodsDiffer(now, days(100, 101), false)).toBe('real')
    expect(periodsDiffer(days(70, Number.NaN), days(100, 101), false)).toBeUndefined()
  })

  it('is not sure of a change that its weeks have the other way round', () => {
    expect(periodsDiffer(days(70, 71), days(100, 101), true)).toBe('chance')
    expect(periodsDiffer(days(100, 101), days(70, 71), false)).toBe('chance')
    expect(periodsDiffer(days(100, 101), days(100, 101), true)).toBe('chance')
  })
})

// The same numbers each time.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
}

// A shop with quiet weekends, slow growth, and a sale every sixth week if it has any.
const shopWeeks = (random: () => number, sales: boolean) =>
  Array.from({ length: 26 }, (_, week) => {
    const level = 1000 * 1.01 ** week * (0.95 + 0.1 * random()) * (sales && week % 6 === 4 ? 1.5 : 1)
    return Array.from({ length: 7 }, (_, day) => level * (day > 4 ? 0.4 : 1) * (0.9 + 0.2 * random()))
  })

const TRIES = 1000

// How often two periods of `count` weeks come out as real, once the later one is `times` as busy.
const shareReal = (count: number, times: number, pick: () => number[][]) => {
  const words = Array.from({ length: TRIES }, () => {
    const weeks = pick()
    const before = weeks.slice(0, count).flat()
    const now = weeks.slice(count, 2 * count).flatMap(week => week.map(value => times * value))
    return periodsDiffer(now, before, sum(now) > sum(before))
  })
  return words.filter(word => word === 'real').length / TRIES
}

describe('the weeks of one shop against each other', () => {
  it.each([2, 3, 4, 8, 12])('come out as real at most 1 time in 20 once shuffled, with %i a period', count => {
    const random = seeded(count)
    const weeks = shopWeeks(random, true)
    const shuffle = shuffler(random)
    expect(shareReal(count, 1, () => shuffle([...weeks]))).toBeLessThanOrEqual(0.05)
  })

  it('come out as real nearly always after a change of 30%, with no sale in between', () => {
    const random = seeded(1)
    for (const times of [0.7, 1.3]) expect(shareReal(4, times, () => shopWeeks(random, false))).toBeGreaterThan(0.95)
  })
})
