import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { getIndexedColor } from '@/lib/event-colors'
import { MAX_FORMULAS } from './formula'
import { AddFormulaButton, FormulaRows } from './formula-editor'
import { createFormula, type FormulasController } from './formula-state'

const controller = (...expressions: string[]): FormulasController => ({
  formulas: expressions.map(expression => createFormula(expression)),
  add: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
})

it('says under a formula what is wrong with it', () => {
  render(<FormulaRows formulas={controller('C / A')} rows={2} />)
  expect(screen.getByText("There's no row C. This chart has rows A and B.")).toBeTruthy()
})

it('types any space a formula is given as a plain one', () => {
  const formulas = controller('')
  render(<FormulaRows formulas={formulas} rows={2} />)
  fireEvent.change(screen.getByLabelText('Formula'), { target: { value: 'B\u00a0/\tA' } })
  expect(formulas.update).toHaveBeenCalledWith(formulas.formulas[0].id, { expression: 'B / A' })
})

it('takes the Cyrillic letters that look like a row’s for that row', () => {
  const formulas = controller('')
  render(<FormulaRows formulas={formulas} rows={2} />)
  fireEvent.change(screen.getByLabelText('Formula'), { target: { value: '\u0412 / \u0430' } })
  expect(formulas.update).toHaveBeenCalledWith(formulas.formulas[0].id, { expression: 'B / a' })
})

it('leaves the caret after a Cyrillic letter typed in the middle', () => {
  const Row = () => {
    const [formula, setFormula] = useState(() => createFormula('(B + ) / A'))
    const formulas = {
      ...controller(),
      formulas: [formula],
      update: (_: string, to: object) => setFormula({ ...formula, ...to }),
    }
    return <FormulaRows formulas={formulas} rows={3} />
  }
  render(<Row />)
  const field = screen.getByLabelText<HTMLInputElement>('Formula')
  fireEvent.change(field, { target: { value: '(B + \u0421) / A', selectionStart: 6, selectionEnd: 6 } })
  expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['(B + C) / A', 6, 6])
})

it('offers no formula past the cap', () => {
  const { rerender } = render(<AddFormulaButton formulas={controller()} />)
  expect(screen.queryByText('Formula')).toBeTruthy()
  rerender(<AddFormulaButton formulas={controller(...Array.from({ length: MAX_FORMULAS }, () => 'A'))} />)
  expect(screen.queryByText('Formula')).toBeNull()
})

it('colours a formula as its line, which a blank formula before it takes no colour from', () => {
  const { container } = render(<FormulaRows formulas={controller('', 'B / A')} rows={2} />)
  const dots = [...container.querySelectorAll<HTMLElement>('span.rounded-full')].map(dot => dot.style.background)
  const expected = render(<span style={{ background: getIndexedColor(0).dot }} />).container.firstElementChild
  expect(dots[1]).toBe((expected as HTMLElement).style.background)
})
