import { describe, expect, it } from 'vitest'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { TIME_RANGE_PRESETS } from './date-presets'
import { alwaysRange, rollingLabel, rollingRange } from './rolling-range'

const NAMES = TIME_RANGE_PRESETS.map(({ label }) => String(label))

describe('the name of a range', () => {
  it('is known for every range that Insights offers, both ways', () => {
    const ranges = NAMES.map(rollingRange)
    expect(ranges.map(range => range && rollingLabel(range))).toEqual(NAMES)
    expect(new Set(ranges).size).toBe(Object.values(RollingRange).filter(value => Number(value) > 0).length)
  })

  it('has a sentence of its own that says it moves along', () => {
    const says = NAMES.map(name => alwaysRange(rollingRange(name)!))
    expect(says).toContain('Always the last 30 days')
    expect(says).toContain('Always yesterday')
    expect(new Set(says).size).toBe(NAMES.length)
  })

  it('is missing for dates that somebody picked, and for a range from a later version', () => {
    expect(rollingRange(undefined)).toBeUndefined()
    expect(rollingRange('Nov 29 – Dec 29')).toBeUndefined()
    expect(rollingLabel(RollingRange.UNSPECIFIED)).toBeUndefined()
    expect(rollingLabel(99 as RollingRange)).toBeUndefined()
    expect(alwaysRange(99 as RollingRange)).toBeUndefined()
  })
})
