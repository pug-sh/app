import { describe, expect, it } from 'vitest'
import { compactNumber } from './format'

describe('compactNumber', () => {
  it.each([
    [999, '999'],
    [1000, '1K'],
    [27_412, '27.4K'],
    [999_949, '999.9K'],
    [1_234_567, '1.2M'],
    [2_500_000_000, '2.5B'],
    [-27_412, '-27.4K'],
  ])('prints %s as %s', (value, text) => {
    expect(compactNumber(value)).toBe(text)
  })

  // Rounding can fill the unit it was picked for: 999.96K is 1M.
  it.each([
    [999_960, '1M'],
    [999_999_999, '1B'],
  ])('carries %s into %s', (value, text) => {
    expect(compactNumber(value)).toBe(text)
  })

  it('takes a bigint', () => {
    expect(compactNumber(1_500_000_000n)).toBe('1.5B')
  })
})
