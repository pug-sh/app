import { describe, expect, it } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { alignRangeStart, autoGranularity, GRANULARITY_MAX_RANGE_MS, isShortFor } from './granularity'

// Fixed UTC instants and named zones, so the result doesn't depend on the machine's local zone.
describe('alignRangeStart', () => {
  it('floors to the reporting-zone bucket start', () => {
    const range = { from: new Date('2026-07-20T18:00:00Z'), to: new Date('2026-07-20T19:00:00Z') }
    expect(alignRangeStart(range, Granularity.DAY, 'UTC')).toEqual(new Date('2026-07-20T00:00:00Z'))
  })

  // A ~365-day window the picker accepts: flooring pulls `from` back to the previous zone-day
  // start, which pushes the span past the backend's 365-day cap for Day and gets the query
  // rejected. Keeping the requested start is what makes it sendable.
  it('keeps the requested start when flooring would breach the granularity cap', () => {
    const range = { from: new Date('2025-07-21T00:00:00Z'), to: new Date('2026-07-20T19:10:00Z') }
    const floored = new Date('2025-07-20T04:00:00Z')
    expect(range.to.getTime() - floored.getTime()).toBeGreaterThan(GRANULARITY_MAX_RANGE_MS[Granularity.DAY])

    const aligned = alignRangeStart(range, Granularity.DAY, 'America/New_York')
    expect(aligned).toEqual(range.from)
    expect(range.to.getTime() - aligned.getTime()).toBeLessThanOrEqual(GRANULARITY_MAX_RANGE_MS[Granularity.DAY])
  })

  it('leaves the start alone for granularities with no bucket boundary', () => {
    const range = { from: new Date('2026-07-20T18:34:00Z'), to: new Date('2026-07-20T19:00:00Z') }
    expect(alignRangeStart(range, Granularity.UNSPECIFIED, 'UTC')).toEqual(range.from)
  })
})

// Ranges as the pickers make them, from a day's midnight to a day's last millisecond. They are New York's, where the
// clocks go back on November 1, 2026 and forward on March 8.
describe('autoGranularity', () => {
  it.each([
    ['one day', '2026-10-27T04:00:00Z', '2026-10-28T03:59:59.999Z'],
    ['two days', '2026-10-27T04:00:00Z', '2026-10-29T03:59:59.999Z'],
    ['three days', '2026-10-27T04:00:00Z', '2026-10-30T03:59:59.999Z'],
    ['the 25 hours of the day the clocks go back', '2026-11-01T04:00:00Z', '2026-11-02T04:59:59.999Z'],
    ['the 73 hours of three days with that day in them', '2026-10-31T04:00:00Z', '2026-11-03T04:59:59.999Z'],
  ])('splits %s into hours', (_, from, to) => {
    expect(autoGranularity({ from: new Date(from), to: new Date(to) })).toBe(Granularity.HOUR)
  })

  it.each([
    ['four days', '2026-10-27T04:00:00Z', '2026-10-31T03:59:59.999Z'],
    ['the 95 hours of four days when the clocks go forward', '2026-03-06T05:00:00Z', '2026-03-10T03:59:59.999Z'],
  ])('splits %s into days', (_, from, to) => {
    expect(autoGranularity({ from: new Date(from), to: new Date(to) })).toBe(Granularity.DAY)
  })
})

describe('isShortFor', () => {
  const { HOUR, DAY, WEEK, MONTH } = Granularity

  it.each([
    ['twenty days', WEEK, '2026-09-07T04:00:00Z', '2026-09-27T03:59:59.999Z', true],
    ['three weeks', WEEK, '2026-09-07T04:00:00Z', '2026-09-28T03:59:59.999Z', false],
    [
      'the 481 hours of twenty days when the clocks go back',
      WEEK,
      '2026-10-20T04:00:00Z',
      '2026-11-09T04:59:59.999Z',
      true,
    ],
    [
      'the 503 hours of three weeks when they go forward',
      WEEK,
      '2026-03-01T05:00:00Z',
      '2026-03-22T03:59:59.999Z',
      false,
    ],
    ['83 days', MONTH, '2026-06-01T04:00:00Z', '2026-08-23T03:59:59.999Z', true],
    ['84 days', MONTH, '2026-06-01T04:00:00Z', '2026-08-24T03:59:59.999Z', false],
    // "Last 3 months", picked on the first minute of a May.
    ['the shortest three months there are', MONTH, '2026-02-02T05:00:00Z', '2026-05-01T04:01:00Z', false],
    ['one day', DAY, '2026-09-07T04:00:00Z', '2026-09-08T03:59:59.999Z', false],
    ['one hour', HOUR, '2026-09-07T04:00:00Z', '2026-09-07T05:00:00Z', false],
  ])('knows whether %s are too few for a board by its granularity (%i)', (_, granularity, from, to, short) => {
    expect(isShortFor(granularity, { from: new Date(from), to: new Date(to) })).toBe(short)
  })
})
