import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { speakTestLanguage } from '@/test/test-language'
import { formatClock, formatDateTime, formatDay, formatLocalDate, formatUTCDate, validDate } from './timestamp'

const originalTZ = process.env.TZ

afterEach(() => void vi.useRealTimers())
afterAll(() => {
  process.env.TZ = originalTZ
})

describe('formatUTCDate', () => {
  // CI runs TZ=UTC, where dropping `timeZone: 'UTC'` changes nothing and this cannot go red.
  it('renders the UTC calendar day from a western local zone', () => {
    process.env.TZ = 'America/Los_Angeles'
    expect(formatUTCDate(new Date('2026-07-10T00:00:00Z'))).toBe('Jul 10, 2026')
  })

  it('renders the UTC calendar day from an eastern local zone', () => {
    process.env.TZ = 'Pacific/Kiritimati'
    expect(formatUTCDate(new Date('2026-07-10T23:59:00Z'))).toBe('Jul 10, 2026')
  })
})

describe('formatLocalDate', () => {
  // Neither is a UTC boundary, so UTC dates them a day off the charge the customer sees.
  it('renders the local calendar day for an instant that is not a UTC boundary', () => {
    process.env.TZ = 'Pacific/Kiritimati'
    expect(formatLocalDate(new Date('2026-09-30T22:00:00Z'))).toBe('Oct 1, 2026')

    process.env.TZ = 'America/Los_Angeles'
    expect(formatLocalDate(new Date('2026-10-01T02:00:00Z'))).toBe('Sep 30, 2026')
  })

  // New York and Lima are both five hours behind UTC in January, and an hour apart in July.
  it('follows the machine to a zone with the same offset today', () => {
    vi.setSystemTime(Date.UTC(2026, 0, 15))
    const at = new Date('2026-07-10T04:30:00Z')
    process.env.TZ = 'America/New_York'
    expect(formatLocalDate(at)).toBe('Jul 10, 2026')
    process.env.TZ = 'America/Lima'
    expect(formatLocalDate(at)).toBe('Jul 9, 2026')
  })
})

// They keep a formatter between calls, and a formatter keeps the zone and the language it was built in.
describe('formatClock and formatDateTime', () => {
  it('follow the machine to another zone', () => {
    const at = new Date(Date.UTC(2026, 0, 15, 10, 0, 0))
    process.env.TZ = 'UTC'
    expect(formatClock(at)).toBe('10:00:00')
    process.env.TZ = 'America/Los_Angeles'
    expect(formatClock(at)).toBe('02:00:00')
    expect(formatDateTime(at)).toBe('Jan 15, 02:00')
  })

  it('follow the app to another language', () => {
    const at = new Date(Date.UTC(2026, 0, 15, 10, 0, 0))
    process.env.TZ = 'UTC'
    expect(formatDateTime(at)).toBe('Jan 15, 10:00')
    speakTestLanguage()
    expect(formatDateTime(at)).toBe('1月15日, 10:00')
  })
})

describe('formatDay', () => {
  it('names the last two days and dates the others, shorter in a column', () => {
    process.env.TZ = 'UTC'
    vi.setSystemTime(Date.UTC(2026, 8, 3, 1))
    const day = (date: number, length?: 'short') => formatDay(new Date(Date.UTC(2026, 8, date, 23)), length)
    expect([day(3), day(2, 'short'), day(1)]).toEqual(['Today', 'Yesterday', 'Tuesday, September 1'])
    expect(day(1, 'short')).toBe('Tue, Sep 1')
  })
})

describe('validDate', () => {
  it('rejects the Invalid Date protobuf-es returns for an out-of-range stamp', () => {
    // Truthy, so a bare null check passes it to Intl.DateTimeFormat, which throws during render.
    expect(validDate(new Date(Number.NaN))).toBeNull()
    expect(validDate(null)).toBeNull()

    const real = new Date('2026-08-01T00:00:00Z')
    expect(validDate(real)).toBe(real)
  })
})
