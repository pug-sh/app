import { t } from '@lingui/core/macro'

// Keep in step with the server's parser (internal/core/insights/formula): formula-cases.json copies its testdata/cases.json.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export const MAX_FORMULAS = 10
export const MAX_EXPRESSION_LENGTH = 200
export const MAX_NAME_LENGTH = 100

// The Cyrillic letters drawn like a row's: А and В typed on a Russian keyboard would be refused with nothing to see wrong.
const LOOKALIKES = 'АВСЕНКМОРТХ'
const LOOKED_LIKE = 'ABCEHKMOPTX'

/** An expression as someone typed it, in letters, signs and spaces a formula takes. */
export const cleanExpression = (typed: string) =>
  typed
    // A Chinese input method types a wide （ or ＋.
    .normalize('NFKC')
    .replace(/\s/g, ' ')
    .replace(/[АВСЕНКМОРТХ]/gi, letter => {
      const row = LOOKED_LIKE[LOOKALIKES.indexOf(letter.toUpperCase())]
      return letter === letter.toUpperCase() ? row : row.toLowerCase()
    })

type BinaryOperator = '+' | '-' | '*' | '/' | '%' | '**'

export type FormulaNode =
  | { kind: 'number'; value: number }
  | { kind: 'row'; index: number }
  | { kind: 'negate'; operand: FormulaNode }
  | { kind: 'binary'; operator: BinaryOperator; left: FormulaNode; right: FormulaNode }

type Token = { kind: 'number' | 'row' | 'operator' | 'open' | 'close'; text: string }

class FormulaError extends Error {}

const fail = (message: string): never => {
  throw new FormulaError(message)
}

const show = ({ kind, text }: Token) => (kind === 'number' || kind === 'row' ? text : t`"${text}"`)

const isDigit = (c: string) => c >= '0' && c <= '9'
const isLetter = (c: string) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')

const checkRow = (letter: string, rows: number) => {
  if (LETTERS.indexOf(letter) < rows) return
  if (rows === 0) fail(t`There's no row ${letter}. This chart has no rows yet.`)
  if (rows === 1) fail(t`There's no row ${letter}. This chart has only row A.`)
  if (rows === 2) fail(t`There's no row ${letter}. This chart has rows A and B.`)
  const last = LETTERS[rows - 1]
  fail(t`There's no row ${letter}. This chart has rows A to ${last}.`)
}

const tokenize = (expression: string, rows: number) => {
  const tokens: Token[] = []
  let i = 0
  while (i < expression.length) {
    const c = expression[i]
    if (c === ' ') {
      i++
    } else if (isDigit(c) || c === '.') {
      let j = i
      while (j < expression.length && (isDigit(expression[j]) || expression[j] === '.')) j++
      const text = expression.slice(i, j)
      if (text === '.' || text.split('.').length > 2) fail(t`"${text}" isn't a number.`)
      tokens.push({ kind: 'number', text })
      i = j
    } else if (isLetter(c)) {
      let j = i
      while (j < expression.length && isLetter(expression[j])) j++
      if (j - i > 1) {
        fail(
          t`Formulas only do arithmetic between rows, like (A + B) / 2. To total or average a row, change its aggregation.`,
        )
      }
      const letter = c.toUpperCase()
      checkRow(letter, rows)
      tokens.push({ kind: 'row', text: letter })
      i = j
    } else if (expression.startsWith('**', i)) {
      tokens.push({ kind: 'operator', text: '**' })
      i += 2
    } else if ('+-*/%'.includes(c)) {
      tokens.push({ kind: 'operator', text: c })
      i++
    } else if (c === '(' || c === ')') {
      tokens.push({ kind: c === '(' ? 'open' : 'close', text: c })
      i++
    } else {
      const char = String.fromCodePoint(expression.codePointAt(i) ?? 0)
      if (char === '^') fail(t`Formulas can't use "^". For a power, write **, like A ** 2.`)
      if (char === '?') fail(t`Replace the ? with a row. The row it stood for was removed.`)
      fail(t`Formulas can't use "${char}". They take rows, numbers, + - * / % ** and parentheses.`)
    }
  }
  return tokens
}

// Python's precedence: ** binds tighter than a unary minus on its left and looser than one on its right, so -A ** 2
// is -(A ** 2).
const parseTokens = (tokens: Token[]) => {
  let pos = 0
  let depth = 0
  const at = (...operators: string[]) =>
    pos < tokens.length && tokens[pos].kind === 'operator' && operators.includes(tokens[pos].text)
  const missingOperator = () => {
    const before = show(tokens[pos - 1])
    const after = show(tokens[pos])
    return fail(t`Put an operator between ${before} and ${after}.`)
  }
  const missingOperand = () => {
    const before = show(tokens[pos - 1])
    return fail(t`Add a row or a number after ${before}.`)
  }

  const sum = (): FormulaNode => {
    let left = product()
    while (at('+', '-')) {
      const operator = tokens[pos++].text as BinaryOperator
      left = { kind: 'binary', operator, left, right: product() }
    }
    return left
  }
  const product = (): FormulaNode => {
    let left = unary()
    while (at('*', '/', '%')) {
      const operator = tokens[pos++].text as BinaryOperator
      left = { kind: 'binary', operator, left, right: unary() }
    }
    return left
  }
  const unary = (): FormulaNode => {
    if (at('-')) {
      pos++
      return { kind: 'negate', operand: unary() }
    }
    const base = atom()
    if (!at('**')) return base
    pos++
    return { kind: 'binary', operator: '**', left: base, right: unary() }
  }
  const atom = (): FormulaNode => {
    if (pos === tokens.length) return missingOperand()
    const token = tokens[pos]
    if (token.kind === 'number') {
      pos++
      return { kind: 'number', value: Number(token.text) }
    }
    if (token.kind === 'row') {
      pos++
      return { kind: 'row', index: LETTERS.indexOf(token.text) }
    }
    if (token.kind === 'open') {
      pos++
      depth++
      const inner = sum()
      if (pos === tokens.length) fail(t`Close every "(" with a ")".`)
      if (tokens[pos].kind !== 'close') missingOperator()
      pos++
      depth--
      return inner
    }
    if (token.kind === 'close') {
      if (depth === 0) fail(t`There's a ")" with no "(" before it.`)
      if (tokens[pos - 1].kind === 'open') fail(t`Put a row or a number inside the parentheses.`)
    } else if (pos === 0) {
      const first = show(token)
      fail(t`Start with a row or a number, not ${first}.`)
    }
    return missingOperand()
  }

  const node = sum()
  if (pos < tokens.length) {
    if (tokens[pos].kind === 'close') fail(t`There's a ")" with no "(" before it.`)
    missingOperator()
  }
  return node
}

export const parseFormula = (expression: string, rows: number): { node: FormulaNode } | { error: string } => {
  try {
    const tokens = tokenize(expression, rows)
    if (tokens.length === 0) return { error: t`Write a formula, like B / A.` }
    return { node: parseTokens(tokens) }
  } catch (err) {
    if (err instanceof FormulaError) return { error: err.message }
    throw err
  }
}

const evaluate = (node: FormulaNode, rows: readonly number[]): number => {
  switch (node.kind) {
    case 'number':
      return node.value
    case 'row':
      return rows[node.index] ?? Number.NaN
    case 'negate':
      return -evaluate(node.operand, rows)
    case 'binary': {
      const left = evaluate(node.left, rows)
      const right = evaluate(node.right, rows)
      // Or NaN ** 0 would be 1, and 1 / (A / 0) would be 0.
      if (!Number.isFinite(left) || !Number.isFinite(right)) return Number.NaN
      switch (node.operator) {
        case '+':
          return left + right
        case '-':
          return left - right
        case '*':
          return left * right
        case '/':
          return left / right
        case '%':
          return left % right
        case '**':
          return left ** right
      }
    }
  }
}

// NaN is no value: a row with none, a division by zero, or a result too large to draw.
export const evaluateFormula = (node: FormulaNode, rows: readonly number[]) => {
  const value = evaluate(node, rows)
  return Number.isFinite(value) ? value : Number.NaN
}

export const rowsRead = (node: FormulaNode): number[] => {
  if (node.kind === 'row') return [node.index]
  if (node.kind === 'negate') return rowsRead(node.operand)
  if (node.kind === 'binary') return [...rowsRead(node.left), ...rowsRead(node.right)]
  return []
}

// After the rows change: each letter follows its row to its new place, and a letter for a removed row becomes ?. One that
// had no row yet is for the next new row.
export const reletter = (expression: string, before: readonly unknown[], after: readonly unknown[]) => {
  const rows = [...before, ...after.filter(row => !before.includes(row))]
  return expression.replace(/[A-Za-z]/g, letter => {
    const index = LETTERS.indexOf(letter.toUpperCase())
    const place = index < rows.length ? after.indexOf(rows[index]) : index - rows.length + after.length
    const moved = LETTERS[place] ?? '?'
    return letter === letter.toUpperCase() ? moved : moved.toLowerCase()
  })
}
