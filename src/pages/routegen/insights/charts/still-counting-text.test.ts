import { describe, expect, it } from 'vitest'
import { countedUntilText, openBucketText, stillCountingText } from './still-counting-text'

const NOW = new Date('2026-12-31T15:20:00Z')

describe('until when a number can still rise', () => {
  it.each<[string, string, string, string]>([
    ['the clock today', '2026-12-31T16:00:00Z', 'UTC', 'Still counting until 16:00'],
    ['midnight, for the end of today', '2027-01-01T00:00:00Z', 'UTC', 'Still counting until midnight'],
    ['the last day that counts', '2027-01-04T00:00:00Z', 'UTC', 'Still counting until Jan 3, 2027'],
    ['the same for one picked in the calendar', '2027-01-03T23:59:59.999Z', 'UTC', 'Still counting until Jan 3, 2027'],
    ['the day and the clock', '2027-01-03T09:30:00Z', 'UTC', 'Still counting until Jan 3, 2027, 09:30'],
    ['the next full minute', '2026-12-31T15:41:20Z', 'UTC', 'Still counting until 15:42'],
    // 15:20 UTC is 20:50 there, and its midnight 18:30 UTC.
    ["midnight in the project's zone", '2026-12-31T18:30:00Z', 'Asia/Kolkata', 'Still counting until midnight'],
    ["the clock in the project's zone", '2026-12-31T16:00:00Z', 'Asia/Kolkata', 'Still counting until 21:30'],
  ])('says %s', (_, end, timeZone, says) => {
    expect(stillCountingText(new Date(end), timeZone, NOW)).toBe(says)
  })

  it('names the day in a zone whose day starts at 01:00 when the clocks change', () => {
    // In Cairo April 24, 2026 has no midnight: April 23 ends at 22:00 UTC, when the clocks go from 24:00 to 01:00.
    const now = new Date('2026-04-20T12:00:00Z')
    expect(stillCountingText(new Date('2026-04-23T22:00:00Z'), 'Africa/Cairo', now)).toBe('Still counting until Apr 23')
  })
})

describe('up to when a number counts', () => {
  it.each<[string, string, string, string]>([
    ['the clock today', '2026-12-31T14:20:00Z', 'UTC', 'Counted until 14:20'],
    ['the last full minute', '2026-12-31T14:20:42Z', 'UTC', 'Counted until 14:20'],
    ['the day and the clock', '2026-12-30T14:20:00Z', 'UTC', 'Counted until Dec 30, 14:20'],
    ['only the day where it ended', '2026-12-30T00:00:00Z', 'UTC', 'Counted until Dec 29'],
    ['the same a millisecond before', '2026-12-29T23:59:59.999Z', 'UTC', 'Counted until Dec 29'],
    ["the clock in the project's zone", '2026-12-31T14:20:00Z', 'Asia/Kolkata', 'Counted until 19:50'],
  ])('says %s', (_, to, timeZone, says) => {
    expect(countedUntilText(new Date(to), timeZone, NOW)).toBe(says)
  })
})

it('says of an open bucket whether it is still counting', () => {
  const open = {
    dates: [new Date('2026-12-31T14:00:00Z'), new Date('2026-12-31T15:00:00Z')],
    from: 0,
    to: new Date('2026-12-31T14:20:00Z'),
    endOf: (index: number) => new Date(Date.UTC(2026, 11, 31, 15 + index)),
  }
  // The page has been open since 14:20: the first hour is over, but nobody has asked again.
  expect(openBucketText(open, 0, 'UTC', NOW)).toBe('Counted until 14:20')
  expect(openBucketText(open, 1, 'UTC', NOW)).toBe('Still counting until 16:00')
})
