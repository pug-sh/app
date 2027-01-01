import { describe, expect, it } from 'vitest'
import { speak } from '@/test/speak'
import { compactNumber, countRead, formatMoney } from './format'
import { formatPercent, formatPercentRange, formatWholeSpan } from './intl'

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

  it.each([
    [999, '999'],
    [27_412, '27,4\u00a0тыс.'],
    [1_234_567, '1,2\u00a0млн'],
    [-2_500_000_000, '-2,5\u00a0млрд'],
  ])('prints %s as %s in Russian', (value, text) => {
    speak('ru')
    expect(compactNumber(value)).toBe(text)
  })
})

describe('countRead', () => {
  it.each([
    [1, 1],
    [21, 21],
    [1001, 1000],
    [1251, 1300],
    [21_004, 21_000],
  ])('reads %s as it is printed', (count, read) => {
    expect(countRead(count, compactNumber(count))).toBe(read)
  })

  // "1,2 mi" takes the form of a whole million, as in "1,2 mi de sessões" and "1,2 M de sesiones", and "1,2 mil" doesn't.
  describe.each([
    ['Portuguese', 'pt'],
    ['Spanish', 'es'],
  ] as const)('in %s', (_, language) => {
    it.each([
      [1_234_567, 'many'],
      [2_500_000_000, 'many'],
      [999_949, 'other'],
      [1_234, 'other'],
    ])('puts %s in the form %s', (count, form) => {
      speak(language)
      expect(new Intl.PluralRules(language).select(countRead(count, compactNumber(count)))).toBe(form)
    })
  })

  it('takes a long number printed whole as it is', () => {
    expect(countRead(1001, '1,001')).toBe(1001)
  })
})

describe('formatMoney', () => {
  it.each([
    [49.99, 'USD', '$49.99'],
    [0.8, 'USD', '$0.80'],
    [0.05, 'USD', '$0.05'],
    [0, 'USD', '$0.00'],
    [1250, 'JPY', '¥1,250'],
    [2.5, 'PUG', 'PUG\u00a02.50'],
    [2.5, 'bones', '2.5 bones'],
  ])('prints %s %s as %s', (amount, currency, text) => {
    expect(formatMoney(amount, currency)).toBe(text)
  })

  // What showing one ad earns.
  it.each([
    [0.0042, '$0.0042'],
    [0.01425, '$0.014'],
    [-0.0042, '-$0.0042'],
  ])('keeps two figures of %s, which cents alone would lose', (amount, text) => {
    expect(formatMoney(amount, 'USD')).toBe(text)
  })
})

describe('formatWholeSpan', () => {
  it.each([
    [7 * 86_400, '7 days'],
    [86_400, '1 day'],
    [36 * 3_600, '36 hours'],
    [3_600, '1 hour'],
    [90 * 60, '90 minutes'],
    [45, '45 seconds'],
    [3_601, '3,601 seconds'],
  ])('says %i seconds as %s', (seconds, text) => {
    expect(formatWholeSpan(seconds)).toBe(text)
  })
})

describe('formatPercent', () => {
  it.each([
    [12.345, 0, '12%'],
    [12.345, 1, '12.3%'],
    [40, 1, '40.0%'],
    [1234.5, 0, '1235%'],
    [0.5, 0, '1%'],
    // Just under halfway, which dividing by 100 first would tip over.
    [1.15, 1, '1.1%'],
  ])('prints %s at %i decimals as %s', (share, digits, text) => {
    expect(formatPercent(share, digits)).toBe(text)
  })

  it('prints it as Russian writes it', () => {
    speak('ru')
    expect(formatPercent(12.345, 1)).toBe('12,3\u00a0%')
  })
})

describe('formatPercentRange', () => {
  // `Intl` has a format for ranges too, which writes the sign twice in English, and a hyphen in Spanish and Chinese.
  it.each([
    ['en', '40.4–59.6%'],
    ['es', '40,4–59,6\u00a0%'],
    ['pt', '40,4–59,6%'],
    ['ru', '40,4–59,6\u00a0%'],
    ['zh', '40.4–59.6%'],
  ] as const)('has one sign for both ends, as %s writes it', (language, text) => {
    speak(language)
    expect(formatPercentRange(40.383, 59.617, 1)).toBe(text)
  })

  it('has as many decimals at both ends', () => {
    expect(formatPercentRange(0, 9.64, 1)).toBe('0.0–9.6%')
    expect(formatPercentRange(1.15, 100, 1)).toBe('1.1–100.0%')
    expect(formatPercentRange(12.345, 40, 0)).toBe('12–40%')
  })
})
