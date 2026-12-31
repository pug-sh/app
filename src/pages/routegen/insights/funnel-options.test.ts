import { describe, expect, it } from 'vitest'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { wholePeriodLimit, windowLabel } from './funnel-options'

describe('windowLabel', () => {
  it.each([
    [7 * 86_400, '7 days'],
    [86_400, '1 day'],
    [36 * 3_600, '36 hours'],
    [3_600, '1 hour'],
    [90 * 60, '90 minutes'],
    [45, '45 seconds'],
    [3_601, '3,601 seconds'],
  ])('says %i seconds as %s', (seconds, text) => {
    expect(windowLabel(seconds)).toBe(text)
  })
})

// All the others are as long from their first day to their last.
it('gives a period that still grows the limit of all of it', () => {
  const limits = TIME_RANGE_PRESETS.map(({ label, resolve }) => [
    label,
    wholePeriodLimit({ ...resolve(), label })?.seconds,
  ])
  expect(limits.filter(([, seconds]) => seconds)).toEqual([
    ['This week', 86_400n],
    ['This month', 604_800n],
    ['This year', 604_800n],
  ])
  const picked = { from: new Date(2026, 11, 1), to: new Date(2026, 11, 20) }
  expect([wholePeriodLimit(picked), wholePeriodLimit(undefined)]).toEqual([undefined, undefined])
})
