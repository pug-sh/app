import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat as Format } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { formatValue } from './value-format'

describe('formatValue', () => {
  it.each([
    [Format.UNSPECIFIED, 27_412.5, '27.4K', '27,412.5'],
    [Format.NUMBER, 27_412.5, '27,412.5', '27,412.5'],
    [Format.COMPACT, 27_412.5, '27.4K', '27.4K'],
    [Format.PERCENT, 0.256, '25.6%', '25.6%'],
    [Format.DURATION_MS, 1500, '1s 500ms', '1s 500ms'],
  ])('prints format %s short and full', (format, value, short, full) => {
    expect(formatValue(value, format, 'short')).toBe(short)
    expect(formatValue(value, format, 'full')).toBe(full)
  })

  it('reads no format as Plain', () => {
    expect(formatValue(27_412, undefined, 'short')).toBe('27.4K')
    expect(formatValue(27_412, undefined, 'full')).toBe('27,412')
  })

  // The locale is pinned, as the dates beside it are: en-IN would group 1,20,000.
  it('groups in en-US', () => {
    expect(formatValue(120_000, Format.NUMBER, 'full')).toBe('120,000')
  })

  it.each([NaN, Infinity])('prints %s as a dash', value => {
    expect(formatValue(value, Format.NUMBER, 'full')).toBe('–')
  })
})

describe('a duration', () => {
  it.each([
    [0, '0s'],
    [0.4, '0s'],
    [850, '850ms'],
    [1000, '1s'],
    [1500, '1s 500ms'],
    [74_600, '1m 15s'],
    [7_500_000, '2h 5m'],
    [90_000_000, '1d 1h'],
    [-1500, '-1s 500ms'],
  ])('of %sms reads %s', (ms, text) => {
    expect(formatValue(ms, Format.DURATION_MS, 'short')).toBe(text)
  })

  // Rounding to the second unit can fill the first: 59.9996s is a minute, not 59s 1000ms.
  it.each([
    [999.6, '1s'],
    [59_999.6, '1m'],
    [3_599_999, '1h'],
    [86_399_999, '1d'],
  ])('of %sms carries into %s', (ms, text) => {
    expect(formatValue(ms, Format.DURATION_MS, 'full')).toBe(text)
  })

  it('groups its days', () => {
    expect(formatValue(862_569_354_522, Format.DURATION_MS, 'full')).toBe('9,983d 11h')
  })
})
