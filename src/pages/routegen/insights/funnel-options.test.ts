import { expect, it } from 'vitest'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { wholePeriodLimit } from './funnel-options'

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
