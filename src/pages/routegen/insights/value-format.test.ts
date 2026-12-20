import { describe, expect, it, vi } from 'vitest'
import { VisualizationOptions_YAxisFormat as Format } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { formatValue } from './value-format'

describe('formatValue', () => {
  it.each([
    [Format.UNSPECIFIED, 27_412.5, '27.4K', '27,412.5'],
    [Format.NUMBER, 27_412.5, '27,412.5', '27,412.5'],
    [Format.COMPACT, 27_412.5, '27.4K', '27.4K'],
    [Format.PERCENT, 0.256, '25.6%', '25.6%'],
    [Format.PERCENT_OF_HUNDRED, 25.6, '25.6%', '25.6%'],
    [Format.DURATION_MS, 1500, '1s 500ms', '1s 500ms'],
    [Format.DURATION_SECONDS, 1.5, '1s 500ms', '1s 500ms'],
    [Format.DURATION_MINUTES, 75, '1h 15m', '1h 15m'],
    [Format.DURATION_HOURS, 30, '1d 6h', '1d 6h'],
    [Format.SIZE_BYTES, 1_234_567, '1.2 MB', '1.2 MB'],
    [Format.CURRENCY_USD, 27_412.5, '$27.4K', '$27,412.50'],
    [Format.CURRENCY_EUR, 27_412.5, '€27.4K', '€27,412.50'],
    [Format.CURRENCY_GBP, 27_412.5, '£27.4K', '£27,412.50'],
    [Format.CURRENCY_INR, 27_412.5, '₹27.4K', '₹27,412.50'],
    [Format.CURRENCY_JPY, 27_412.5, '¥27.4K', '¥27,413'],
  ])('prints format %s short and full', (format, value, short, full) => {
    expect(formatValue(value, format, 'short')).toBe(short)
    expect(formatValue(value, format, 'full')).toBe(full)
  })

  it('reads no format as Plain', () => {
    expect(formatValue(27_412, undefined, 'short')).toBe('27.4K')
    expect(formatValue(27_412, undefined, 'full')).toBe('27,412')
  })

  it.each([
    [12.345, '12.345'],
    [0.004, '0.004'],
  ])('prints Plain %s alike short and full', (value, text) => {
    expect(formatValue(value, Format.UNSPECIFIED, 'short')).toBe(text)
    expect(formatValue(value, Format.UNSPECIFIED, 'full')).toBe(text)
  })

  // Each formatter names its locale, as the dates beside them do: a German browser would read 12,5.
  it('prints en-US in a browser set to another locale', async () => {
    const BrowserNumberFormat = Intl.NumberFormat
    vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locales, options) {
      return new BrowserNumberFormat(locales ?? 'de-DE', options)
    })
    vi.resetModules()
    const fresh = await import('./value-format')
    expect(fresh.formatValue(12.5, Format.UNSPECIFIED, 'short')).toBe('12.5')
    expect(fresh.formatValue(-27_412, Format.UNSPECIFIED, 'full')).toBe('-27,412')
    expect(fresh.formatValue(1234.5, Format.NUMBER, 'full')).toBe('1,234.5')
  })

  it('shortens a negative in Plain as it does a positive', () => {
    expect(formatValue(-27_412, Format.UNSPECIFIED, 'short')).toBe('-27.4K')
  })

  it.each([
    [Format.UNSPECIFIED, '0'],
    [Format.NUMBER, '0'],
    [Format.COMPACT, '0'],
    [Format.PERCENT, '0.0%'],
    [Format.PERCENT_OF_HUNDRED, '0.0%'],
  ])('prints a negative too small for format %s as %s', (format, text) => {
    expect(formatValue(-0.0001, format, 'full')).toBe(text)
    expect(formatValue(-0, format, 'short')).toBe(text)
  })

  // An average of amounts is rarely a whole number of cents.
  it('prints money at its own decimals, short and full alike below 1,000', () => {
    expect(formatValue(34.578, Format.CURRENCY_USD, 'full')).toBe('$34.58')
    expect(formatValue(34.578, Format.CURRENCY_USD, 'short')).toBe('$34.58')
    expect(formatValue(1.005, Format.CURRENCY_USD, 'short')).toBe(formatValue(1.005, Format.CURRENCY_USD, 'full'))
    expect(formatValue(34.578, Format.CURRENCY_JPY, 'full')).toBe('¥35')
    expect(formatValue(-0.0001, Format.CURRENCY_USD, 'full')).toBe('$0.00')
  })

  // An axis from 0 to 1,200 reads $0, $200 ... $1K, $1.2K, not $200.00 beside $1.2K.
  it('drops the cents of a whole amount where room is short, and carries one that rounds to 1,000', () => {
    expect(formatValue(200, Format.CURRENCY_USD, 'short')).toBe('$200')
    expect(formatValue(200, Format.CURRENCY_USD, 'full')).toBe('$200.00')
    expect(formatValue(999.996, Format.CURRENCY_USD, 'short')).toBe('$1K')
    expect(formatValue(999.6, Format.CURRENCY_JPY, 'short')).toBe('¥1K')
    expect(formatValue(999.4, Format.CURRENCY_JPY, 'short')).toBe('¥999')
  })

  it('keeps the sign of a negative it can print', () => {
    expect(formatValue(-0.004, Format.UNSPECIFIED, 'full')).toBe('-0.004')
    expect(formatValue(-0.5, Format.PERCENT, 'full')).toBe('-50.0%')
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

  it.each([
    [Format.DURATION_MS, 5_400_000],
    [Format.DURATION_SECONDS, 5400],
    [Format.DURATION_MINUTES, 90],
    [Format.DURATION_HOURS, 1.5],
  ])('in format %s reads %s as the same hour and a half', (format, value) => {
    expect(formatValue(value, format, 'full')).toBe('1h 30m')
  })

  it('groups its days', () => {
    expect(formatValue(862_569_354_522, Format.DURATION_MS, 'full')).toBe('9,983d 11h')
  })
})

describe('a size', () => {
  it.each([
    [0, '0 B'],
    [512.4, '512 B'],
    [1500, '1.5 KB'],
    [1_234_567, '1.2 MB'],
    [2_500_000_000, '2.5 GB'],
    [3e12, '3 TB'],
    [-1500, '-1.5 KB'],
  ])('of %s bytes reads %s', (bytes, text) => {
    expect(formatValue(bytes, Format.SIZE_BYTES, 'full')).toBe(text)
  })

  it.each([
    [999.6, '1 KB'],
    [999_960, '1 MB'],
  ])('of %s bytes carries into %s', (bytes, text) => {
    expect(formatValue(bytes, Format.SIZE_BYTES, 'short')).toBe(text)
  })
})
