import { describe, expect, it } from 'vitest'
import { speak } from '@/test/speak'
import { cleanExpression, evaluateFormula, parseFormula, reletter } from './formula'
import cases from './formula-cases.json'

// A copy of the server's internal/core/insights/formula/testdata/cases.json, so the two parsers agree.
describe('parseFormula', () => {
  it.each(cases)('reads "$expression" over $rows rows', ({ expression, rows, error }) => {
    const parsed = parseFormula(expression, rows)
    expect('error' in parsed ? parsed.error : undefined).toBe(error)
  })

  it('quotes a sign as the language quotes', () => {
    speak('ru')
    expect(parseFormula('A + *', 1)).toEqual({ error: expect.stringContaining('«+»') })
  })
})

it('takes each Cyrillic letter for the row it is drawn like', () => {
  expect(cleanExpression('АВСЕНКМОРТХ авсенкмортх')).toBe('ABCEHKMOPTX abcehkmoptx')
})

it('takes the wide signs an input method types', () => {
  expect(cleanExpression('（Ａ＋ｂ）／１０．５　＊　１００％２')).toBe('(A+b)/10.5 * 100%2')
})

describe('evaluateFormula', () => {
  const run = (expression: string, rows: number[]) => {
    const parsed = parseFormula(expression, rows.length)
    if ('error' in parsed) throw new Error(parsed.error)
    return evaluateFormula(parsed.node, rows)
  }

  it("follows Python's precedence", () => {
    expect(run('-A ** 2', [3])).toBe(-9)
    expect(run('2 ** 3 ** 2', [0])).toBe(512)
    expect(run('A ** -1', [4])).toBe(0.25)
    expect(run('A - -B', [2, 3])).toBe(5)
    expect(run('A + B * 2', [1, 3])).toBe(7)
    expect(run('(A + B) / 2', [1, 3])).toBe(2)
    expect(run('A % 3 * 2', [7])).toBe(2)
  })

  it('reads lowercase letters as their rows', () => {
    expect(run('b / a', [2, 8])).toBe(4)
  })

  it('has no value for a division by zero, a row with no value or an overflow', () => {
    expect(run('A / B', [1, 0])).toBeNaN()
    expect(run('A % B', [1, 0])).toBeNaN()
    expect(run('1 / (A / B)', [1, 0])).toBeNaN()
    expect(run('A + 1', [Number.NaN])).toBeNaN()
    expect(run('10 ** 400', [0])).toBeNaN()
    expect(run('(A / B) ** 0', [1, 0])).toBeNaN()
    expect(run('A ** 0', [Number.NaN])).toBeNaN()
    expect(run('1 / 10 ** 400', [0])).toBeNaN()
    expect(run('A ** 0', [5])).toBe(1)
  })
})

describe('reletter', () => {
  const rows = ['visit', 'signup', 'purchase']

  it('moves later letters up with their rows, and marks a removed one', () => {
    expect(reletter('C / B', rows, ['signup', 'purchase'])).toBe('B / A')
    expect(reletter('c / a', rows, ['visit', 'purchase'])).toBe('b / a')
    expect(reletter('B / A * 100', rows, ['signup', 'purchase'])).toBe('A / ? * 100')
    expect(parseFormula('A / ? * 100', 2)).toEqual({
      error: 'Replace the ? with a row. The row it stood for was removed.',
    })
  })

  it('goes with rows that change places', () => {
    expect(reletter('A / b', ['signup', 'purchase'], ['purchase', 'signup'])).toBe('B / a')
    expect(reletter('A / C', rows, ['signup', 'visit'])).toBe('B / ?')
  })

  it('keeps a letter that has no row yet for the next new one', () => {
    expect(reletter('A / C', ['visit', 'signup'], rows)).toBe('A / C')
    expect(reletter('B / C', ['visit', 'signup'], ['signup'])).toBe('A / B')
    expect(reletter('A / B / C', ['purchase'], ['signup', 'purchase'])).toBe('B / A / C')
  })
})
