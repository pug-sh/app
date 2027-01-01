import { create } from '@bufbuild/protobuf'
import { describe, expect, it, vi } from 'vitest'
import {
  VisualizationOptions_YAxisFormat as Format,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { speak } from '@/test/speak'
import {
  formatAmount,
  formatAxisValue,
  formatTimes,
  formatValue,
  formatValues,
  shareInCell,
  tileValueFormat,
} from './value-format'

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
    expect(formatValue(value, { kind: format }, 'short')).toBe(short)
    expect(formatValue(value, { kind: format }, 'full')).toBe(full)
  })

  it('reads no format as Plain', () => {
    expect(formatValue(27_412, undefined, 'short')).toBe('27.4K')
    expect(formatValue(27_412, undefined, 'full')).toBe('27,412')
  })

  it.each([
    [302.844, '302.84'],
    [12.345, '12.35'],
    [0.004, '0.004'],
    [0.0012345, '0.0012'],
  ])('prints Plain %s alike short and full', (value, text) => {
    expect(formatValue(value, { kind: Format.UNSPECIFIED }, 'short')).toBe(text)
    expect(formatValue(value, { kind: Format.UNSPECIFIED }, 'full')).toBe(text)
  })

  // Each formatter names its locale, as the dates beside them do: a German browser would read 12,5.
  it('prints en-US in a browser set to another locale', async () => {
    const BrowserNumberFormat = Intl.NumberFormat
    vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locales, options) {
      return new BrowserNumberFormat(locales ?? 'de-DE', options)
    })
    vi.resetModules()
    const fresh = await import('./value-format')
    expect(fresh.formatValue(12.5, { kind: Format.UNSPECIFIED }, 'short')).toBe('12.5')
    expect(fresh.formatValue(-27_412, { kind: Format.UNSPECIFIED }, 'full')).toBe('-27,412')
    expect(fresh.formatValue(1234.5, { kind: Format.NUMBER }, 'full')).toBe('1,234.5')
  })

  it('shortens a negative in Plain as it does a positive', () => {
    expect(formatValue(-27_412, { kind: Format.UNSPECIFIED }, 'short')).toBe('-27.4K')
  })

  it.each([
    [Format.UNSPECIFIED, '0'],
    [Format.NUMBER, '0'],
    [Format.COMPACT, '0'],
    [Format.PERCENT, '0%'],
    [Format.PERCENT_OF_HUNDRED, '0%'],
  ])('prints a negative zero in format %s as %s', (format, text) => {
    expect(formatValue(-0, { kind: format }, 'short')).toBe(text)
  })

  it.each([Format.NUMBER, Format.COMPACT])('drops the sign of a negative format %s rounds to nothing', format => {
    expect(formatValue(-0.0001, { kind: format }, 'full')).toBe('0')
  })

  it('prints Plain ticks 0.005 apart distinctly', () => {
    const ticks = [0, 0.005, 0.01, 0.015, 0.02].map(tick => formatValue(tick, { kind: Format.UNSPECIFIED }, 'short'))
    expect(ticks).toEqual(['0', '0.005', '0.01', '0.015', '0.02'])
  })

  // An average of amounts is rarely a whole number of cents.
  it('prints money at its own decimals, short and full alike below 1,000', () => {
    expect(formatValue(34.578, { kind: Format.CURRENCY_USD }, 'full')).toBe('$34.58')
    expect(formatValue(34.578, { kind: Format.CURRENCY_USD }, 'short')).toBe('$34.58')
    expect(formatValue(1.005, { kind: Format.CURRENCY_USD }, 'short')).toBe(
      formatValue(1.005, { kind: Format.CURRENCY_USD }, 'full'),
    )
    expect(formatValue(34.578, { kind: Format.CURRENCY_JPY }, 'full')).toBe('¥35')
    expect(formatValue(-0.0001, { kind: Format.CURRENCY_USD }, 'full')).toBe('$0.00')
  })

  // An axis from 0 to 1,200 reads $0, $200 ... $1K, $1.2K, not $200.00 beside $1.2K.
  it('drops the cents of a whole amount where room is short, and carries one that rounds to 1,000', () => {
    expect(formatValue(200, { kind: Format.CURRENCY_USD }, 'short')).toBe('$200')
    expect(formatValue(200, { kind: Format.CURRENCY_USD }, 'full')).toBe('$200.00')
    expect(formatValue(999.996, { kind: Format.CURRENCY_USD }, 'short')).toBe('$1K')
    expect(formatValue(999.6, { kind: Format.CURRENCY_JPY }, 'short')).toBe('¥1K')
    expect(formatValue(999.4, { kind: Format.CURRENCY_JPY }, 'short')).toBe('¥999')
  })

  it('keeps the sign of a negative it can print', () => {
    expect(formatValue(-0.004, { kind: Format.UNSPECIFIED }, 'full')).toBe('-0.004')
    expect(formatValue(-0.5, { kind: Format.PERCENT }, 'full')).toBe('-50%')
  })

  // A conversion rate peaking at 0.23% gets ticks 0.05% apart.
  it.each([
    [Format.PERCENT, [0, 0.0005, 0.001, 0.0015, 0.002], ['0%', '0.05%', '0.1%', '0.15%', '0.2%']],
    [Format.PERCENT_OF_HUNDRED, [0, 0.05, 0.1, 0.15, 0.2], ['0%', '0.05%', '0.1%', '0.15%', '0.2%']],
  ])('prints small percent ticks apart in format %s', (format, ticks, labels) => {
    expect(ticks.map(tick => formatValue(tick, { kind: format }, 'short'))).toEqual(labels)
  })

  it.each([
    [Format.PERCENT, 0.29, 123.45],
    [Format.PERCENT_OF_HUNDRED, 29, 12_345],
  ])('prints whole percents without decimals and large ones grouped in format %s', (format, whole, large) => {
    expect(formatValue(whole, { kind: format }, 'full')).toBe('29%')
    expect(formatValue(large, { kind: format }, 'full')).toBe('12,345%')
  })

  it.each([NaN, Infinity])('prints %s as a dash', value => {
    expect(formatValue(value, { kind: Format.NUMBER }, 'full')).toBe('–')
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
    expect(formatValue(ms, { kind: Format.DURATION_MS }, 'short')).toBe(text)
  })

  // Rounding to the second unit can fill the first: 59.9996s is a minute, not 59s 1000ms.
  it.each([
    [999.6, '1s'],
    [59_999.6, '1m'],
    [3_599_999, '1h'],
    [86_399_999, '1d'],
  ])('of %sms carries into %s', (ms, text) => {
    expect(formatValue(ms, { kind: Format.DURATION_MS }, 'full')).toBe(text)
  })

  it.each([
    [Format.DURATION_MS, 5_400_000],
    [Format.DURATION_SECONDS, 5400],
    [Format.DURATION_MINUTES, 90],
    [Format.DURATION_HOURS, 1.5],
  ])('in format %s reads %s as the same hour and a half', (format, value) => {
    expect(formatValue(value, { kind: format }, 'full')).toBe('1h 30m')
  })

  it('groups its days', () => {
    expect(formatValue(862_569_354_522, { kind: Format.DURATION_MS }, 'full')).toBe('9,983d 11h')
  })
})

describe('a rate', () => {
  const rate = { kind: Format.PERCENT, isRate: true }

  // Below 1% one decimal would say 0.0% of 43 in 100,000.
  it.each([
    [0.2741, '27.4%'],
    [1, '100.0%'],
    [0.01, '1.0%'],
    [0.0043, '0.43%'],
    [0.00043, '0.043%'],
    [0, '0.0%'],
  ])('reads %s as %s', (value, text) => {
    expect(formatValue(value, rate, 'full')).toBe(text)
    expect(formatValue(value, rate, 'short')).toBe(text)
  })

  it('is a dash where nobody started', () => {
    expect(formatValue(Number.NaN, rate, 'full')).toBe('–')
  })

  it('has only the digits that an axis needs on it', () => {
    expect([0, 0.05, 0.25, 0.005].map(tick => formatAxisValue(tick, rate))).toEqual(['0%', '5%', '25%', '0.5%'])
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
    expect(formatValue(bytes, { kind: Format.SIZE_BYTES }, 'full')).toBe(text)
  })

  it.each([
    [999.6, '1 KB'],
    [999_960, '1 MB'],
  ])('of %s bytes carries into %s', (bytes, text) => {
    expect(formatValue(bytes, { kind: Format.SIZE_BYTES }, 'short')).toBe(text)
  })
})

it.each([
  [Format.UNSPECIFIED, 27_412, '27,4\u00a0тыс.'],
  [Format.NUMBER, 27_412.5, '27\u00a0412,5'],
  [Format.PERCENT_OF_HUNDRED, 12.5, '12,5\u00a0%'],
  [Format.CURRENCY_USD, 1234, '1,2\u00a0тыс.\u00a0$'],
  [Format.SIZE_BYTES, 1500, '1,5\u00a0КБ'],
  [Format.DURATION_MS, 5_400_000, '1\u00a0ч 30\u00a0мин'],
])('prints format %i in Russian as Russian writes it', (kind, value, text) => {
  speak('ru')
  expect(formatValue(value, { kind }, 'short')).toBe(text)
})

describe('formatValues', () => {
  it('prints Plain values side by side at one precision', () => {
    expect(formatValues([36.5, 31.98, 26.23], { kind: Format.UNSPECIFIED }, 'short')).toEqual([
      '36.50',
      '31.98',
      '26.23',
    ])
    expect(formatValues([1312.4, 912], { kind: Format.UNSPECIFIED }, 'full')).toEqual(['1,312.40', '912.00'])
  })

  it('leaves whole numbers, tiny values and shortened ones as Plain prints them', () => {
    expect(formatValues([448, 208], { kind: Format.UNSPECIFIED }, 'short')).toEqual(['448', '208'])
    expect(formatValues([448, Number.NaN], { kind: Format.UNSPECIFIED }, 'full')).toEqual(['448', '–'])
    expect(formatValues([0.004, 12.5], { kind: Format.UNSPECIFIED }, 'short')).toEqual(['0.004', '12.50'])
    expect(formatValues([8812.4, 12.5], { kind: Format.UNSPECIFIED }, 'short')).toEqual(['8.8K', '12.50'])
  })

  it('aligns at the most decimals Plain gives any of them', () => {
    expect(formatValues([0.014, 0.01], { kind: Format.UNSPECIFIED }, 'short')).toEqual(['0.014', '0.010'])
  })

  it('leaves a format of its own alone', () => {
    expect(formatValues([0.5, 0.256], { kind: Format.PERCENT }, 'short')).toEqual(['50%', '25.6%'])
  })
})

describe('decimals and affixes', () => {
  it.each([
    [Format.NUMBER, 0, 27_412.5, '27,413', '27,413'],
    [Format.NUMBER, 2, 27_412.5, '27,412.50', '27,412.50'],
    [Format.NUMBER, 3, 2.5, '2.500', '2.500'],
    [Format.COMPACT, 2, 27_412.5, '27.41K', '27.41K'],
    [Format.PERCENT, 0, 0.256, '26%', '26%'],
    [Format.PERCENT_OF_HUNDRED, 2, 25.6, '25.60%', '25.60%'],
    [Format.CURRENCY_USD, 0, 27_412.5, '$27K', '$27,413'],
    [Format.CURRENCY_JPY, 2, 12.5, '¥12.50', '¥12.50'],
  ])('prints format %s at %i decimals', (kind, decimals, value, short, full) => {
    expect(formatValue(value, { kind, decimals }, 'short')).toBe(short)
    expect(formatValue(value, { kind, decimals }, 'full')).toBe(full)
  })

  it('shortens money from what rounds to 1,000, as Auto does', () => {
    expect(formatValue(999.996, { kind: Format.CURRENCY_USD, decimals: 2 }, 'short')).toBe('$1.00K')
    expect(formatValue(999.4, { kind: Format.CURRENCY_JPY, decimals: 0 }, 'short')).toBe('¥999')
  })

  it('drops the sign of a negative the decimals round to nothing, before the prefix', () => {
    expect(formatValue(-0.001, { kind: Format.NUMBER, decimals: 0, prefix: '$' }, 'full')).toBe('$0')
    expect(formatValue(-0.004, { kind: Format.PERCENT, decimals: 0, prefix: '~' }, 'full')).toBe('~0%')
    expect(formatValue(-5, { kind: Format.CURRENCY_USD, decimals: 0, prefix: '~' }, 'full')).toBe('~-$5')
  })

  it('leaves Plain, durations and sizes at their own digits', () => {
    expect(formatValue(1.5, { kind: Format.DURATION_SECONDS, decimals: 3 }, 'full')).toBe('1s 500ms')
    expect(formatValue(27_412, { kind: Format.UNSPECIFIED, decimals: 3 }, 'full')).toBe('27,412')
  })

  it('wraps every value, aligned ones too, but not a missing one', () => {
    const format = { kind: Format.UNSPECIFIED, prefix: '~', suffix: ' users' }
    expect(formatValue(27_412, format, 'short')).toBe('~27.4K users')
    expect(formatValues([36.5, 31.98], format, 'full')).toEqual(['~36.50 users', '~31.98 users'])
    expect(formatValue(Number.NaN, format, 'full')).toBe('–')
  })

  it('reads unset decimals off a tile as Auto, and a set 0 as 0', () => {
    const auto = create(VisualizationOptionsSchema, { yAxisFormat: Format.NUMBER })
    expect(tileValueFormat(auto)?.decimals).toBeUndefined()
    const zero = create(VisualizationOptionsSchema, { yAxisFormat: Format.NUMBER, decimals: 0 })
    expect(formatValue(2.5, tileValueFormat(zero), 'full')).toBe('3')
  })
})

describe('formatAmount', () => {
  it.each([
    [2, 'USD', '$2.00', '$2.00'],
    [0.8, 'USD', '$0.80', '$0.80'],
    [0.0996, 'USD', '$0.10', '$0.10'],
    [0, 'USD', '$0.00', '$0.00'],
    [1234.5, 'USD', '$1.2K', '$1,234.50'],
    [999.999, 'USD', '$1K', '$1,000.00'],
    [-1234.5, 'USD', '-$1.2K', '-$1,234.50'],
    [156.4, 'JPY', '¥156', '¥156'],
    [2, undefined, '2.00', '2.00'],
    [1234.5, undefined, '1.2K', '1,234.50'],
  ])('prints %s in %s short and full', (value, currency, short, full) => {
    expect(formatAmount(value, currency, 'short')).toBe(short)
    expect(formatAmount(value, currency, 'full')).toBe(full)
  })

  // Twelve payments of $1 among 3,000 people, or an average of less than a yen.
  it.each([
    [0.05, 'USD', '$0.05'],
    [0.0123, 'USD', '$0.012'],
    [0.004, 'USD', '$0.004'],
    // One cent among 30,000 people.
    [0.01 / 30_000, 'USD', '$0.00000033'],
    [0.4, 'JPY', '¥0.4'],
    [0.004, undefined, '0.004'],
  ])('keeps two figures of %s in %s', (value, currency, text) => {
    expect(formatAmount(value, currency, 'short')).toBe(text)
    expect(formatAmount(value, currency, 'full')).toBe(text)
  })

  it('says 0 for what adding up leaves of it', () => {
    expect(formatAmount(0.1 + 0.2 - 0.3, 'USD', 'short')).toBe('$0.00')
    expect(formatAmount(0.3 - 0.2 - 0.1, 'USD', 'full')).toBe('$0.00')
  })
})

describe('formatTimes', () => {
  it.each([
    [2.4, '2.4', '2.4'],
    [2.438, '2.4', '2.44'],
    [1, '1.0', '1'],
    [0, '0', '0'],
    [0.996, '1.0', '1'],
    [1234.56, '1.2K', '1,234.56'],
  ])('prints %s with one decimal short, and up to two in full', (value, short, full) => {
    expect(formatTimes(value, 'short')).toBe(short)
    expect(formatTimes(value, 'full')).toBe(full)
  })

  // 12 purchases among 3,000 people.
  it.each([
    [0.42, '0.42'],
    [0.0432, '0.043'],
    [0.004, '0.004'],
  ])('keeps two figures of %s', (value, text) => {
    expect(formatTimes(value, 'short')).toBe(text)
    expect(formatTimes(value, 'full')).toBe(text)
  })
})

describe('shareInCell', () => {
  it.each([
    [100, '100%'],
    [7.26, '7%'],
    [0.96, '1%'],
    [0.94, '0.9%'],
    [0.05, '0.1%'],
    [0.03, '<0.1%'],
    [0, '0%'],
  ])('prints %s so that a few never read as nobody', (share, text) => {
    expect(shareInCell(share)).toBe(text)
  })
})
