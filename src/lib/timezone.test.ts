import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it, vi } from 'vitest'
import { CreateRequestSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  browserTimezone,
  civilToInstant,
  floorToZoneBucket,
  nextZoneBucket,
  zonedCivil,
  zoneOffsetMs,
} from './timezone'

describe('browserTimezone', () => {
  // V8 reports '+00:00' under TZ=GMT, and no zone at all under TZ=UTC0.
  it.each([
    ['Asia/Kolkata', 'Asia/Kolkata'],
    ['Etc/GMT+5', 'Etc/GMT+5'],
    ['+00:00', ''],
    [undefined, ''],
  ])('reports %s as %j, which a create request carries past validation', (reported, expected) => {
    vi.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
      resolvedOptions: () => ({ timeZone: reported }),
    } as unknown as Intl.DateTimeFormat)

    const zone = browserTimezone()

    expect(zone).toBe(expected)
    const request = create(CreateRequestSchema, { displayName: 'acme', reportingTimezone: zone })
    expect(createValidator().validate(CreateRequestSchema, request).kind).toBe('valid')
  })
})

// A picked day ends at 23:59:59.999.
describe('a time with milliseconds', () => {
  it.each([
    ['UTC', '2026-06-30T23:59:59.999Z'],
    ['Asia/Kolkata', '2026-06-30T18:29:59.999Z'],
    // The day the clocks go back.
    ['America/New_York', '2026-11-02T04:59:59.999Z'],
  ])('comes back from the calendar in %s as it was', (zone, instant) => {
    const time = new Date(instant)
    expect(civilToInstant(zonedCivil(time, zone), zone)).toEqual(time)
  })

  it.each([0, 1, 999])('has the same offset from UTC at %i ms', ms => {
    expect(zoneOffsetMs('Asia/Kolkata', new Date(Date.UTC(2026, 5, 30) + ms))).toBe(5.5 * 60 * 60_000)
  })
})

describe('a time the clocks skip', () => {
  // These days start at 01:00, and so do ClickHouse's buckets for them.
  it.each([
    ['America/Santiago', '2026-09-05T16:00:00Z', '2026-09-06T04:00:00Z'],
    ['America/Havana', '2026-03-07T17:00:00Z', '2026-03-08T05:00:00Z'],
    ['Africa/Cairo', '2026-04-23T10:00:00Z', '2026-04-23T22:00:00Z'],
  ])('starts a day without a midnight in %s at its first hour', (zone, dayBefore, start) => {
    const next = new Date(start)
    const noon = new Date(next.getTime() + 11 * 60 * 60_000)

    expect(nextZoneBucket(new Date(dayBefore), Granularity.DAY, zone)).toEqual(next)
    expect(floorToZoneBucket(noon, Granularity.DAY, zone)).toEqual(next)
  })

  it('lands as long after the change as it was to be after midnight', () => {
    const skipped = { year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0, ms: 0 }
    // 03:30 in New York and in Los Angeles.
    expect(civilToInstant(skipped, 'America/New_York')).toEqual(new Date('2026-03-08T07:30:00Z'))
    expect(civilToInstant(skipped, 'America/Los_Angeles')).toEqual(new Date('2026-03-08T10:30:00Z'))
  })
})

// ClickHouse has a bucket for each of the two.
it.each([
  ['America/New_York', '2026-11-01T05:30:45.678Z', '2026-11-01T05:00:00Z'],
  ['America/New_York', '2026-11-01T06:30:45.678Z', '2026-11-01T06:00:00Z'],
  // Its hours start at half past by UTC.
  ['Australia/Adelaide', '2026-04-04T15:45:00Z', '2026-04-04T15:30:00Z'],
  ['Australia/Adelaide', '2026-04-04T16:45:00Z', '2026-04-04T16:30:00Z'],
])('floors to the right one of two hours by one name in %s, at %s', (zone, instant, start) => {
  expect(floorToZoneBucket(new Date(instant), Granularity.HOUR, zone)).toEqual(new Date(start))
})

// A Sunday is the last day of its week, as in the server's buckets.
it.each([
  ['a Monday', 'UTC', '2026-03-09T00:00:00Z', '2026-03-09T00:00:00Z'],
  ['a Wednesday', 'UTC', '2026-03-11T15:00:00Z', '2026-03-09T00:00:00Z'],
  ['a Sunday', 'UTC', '2026-03-15T23:59:59.999Z', '2026-03-09T00:00:00Z'],
  ['a Saturday after New Year', 'UTC', '2027-01-02T12:00:00Z', '2026-12-28T00:00:00Z'],
  // Still Sunday by UTC.
  ['a Monday', 'Asia/Kolkata', '2026-03-08T18:30:00Z', '2026-03-08T18:30:00Z'],
  ['the minute before it', 'Asia/Kolkata', '2026-03-08T18:29:00Z', '2026-03-01T18:30:00Z'],
  // The clocks went forward on that Sunday, so the week had an hour less.
  ['a Sunday', 'America/New_York', '2026-03-09T03:59:00Z', '2026-03-02T05:00:00Z'],
])('starts the week of %s in %s, %s, on its Monday', (_, zone, instant, start) => {
  expect(floorToZoneBucket(new Date(instant), Granularity.WEEK, zone)).toEqual(new Date(start))
})

describe('nextZoneBucket', () => {
  const utc = (y: number, mo: number, d: number, h = 0) => new Date(Date.UTC(y, mo, d, h))

  it('steps hour buckets by exactly one hour', () => {
    expect(nextZoneBucket(utc(2026, 6, 20, 9), Granularity.HOUR, 'UTC')).toEqual(utc(2026, 6, 20, 10))
  })

  // NY springs forward 2026-03-08, so that day is 23h: Mar 8 00:00 EST (05:00 UTC) to Mar 9 00:00
  // EDT (04:00 UTC). A fixed +24h step would land an hour into the next day.
  it('steps a DST spring-forward day by 23 hours, not 24', () => {
    expect(nextZoneBucket(utc(2026, 2, 8, 5), Granularity.DAY, 'America/New_York')).toEqual(utc(2026, 2, 9, 4))
  })

  it('steps month buckets across uneven lengths', () => {
    expect(nextZoneBucket(utc(2026, 0, 1), Granularity.MONTH, 'UTC')).toEqual(utc(2026, 1, 1))
    expect(nextZoneBucket(utc(2026, 1, 1), Granularity.MONTH, 'UTC')).toEqual(utc(2026, 2, 1))
  })

  it('steps week buckets by seven days', () => {
    expect(nextZoneBucket(utc(2026, 6, 19), Granularity.WEEK, 'UTC')).toEqual(utc(2026, 6, 26))
  })

  it('has no step to take for Auto/unspecified granularity', () => {
    expect(nextZoneBucket(utc(2026, 6, 20), Granularity.UNSPECIFIED, 'UTC')).toBeNull()
  })
})
