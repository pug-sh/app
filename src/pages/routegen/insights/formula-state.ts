import { type PrimitiveAtom, useAtom } from 'jotai'
import { useCallback, useState } from 'react'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type EventFilterEntry, newEntryId } from '@/hooks/use-event-filters'
import { MAX_FORMULAS, parseFormula, rowsRead, withoutRows } from './formula'

export type FormulaEntry = { readonly id: string; readonly expression: string; readonly name: string }

export type WrittenFormula = { expression: string; name: string }

export const createFormula = (expression = '', name = ''): FormulaEntry => ({ id: newEntryId(), expression, name })

export const parseSpecFormulas = (spec?: InsightQuerySpec) =>
  (spec?.formulas ?? []).map(formula => createFormula(formula.expression, formula.name))

// What a spec keeps of the editor's formulas: one left blank is dropped, as it is still being written.
export const writtenFormulas = (formulas: readonly WrittenFormula[]) =>
  formulas
    .filter(formula => formula.expression.trim())
    .map(formula => ({ expression: formula.expression.trim(), name: formula.name.trim() }))

export const formulaError = (spec: InsightQuerySpec | undefined) => {
  for (const formula of spec?.formulas ?? []) {
    const parsed = parseFormula(formula.expression, spec?.events.length ?? 0)
    if ('error' in parsed) return parsed.error
  }
  return undefined
}

/** Whether a formula takes the numbers of a hidden row. A shared page gets those too, since it works formulas out. */
export const readsHiddenRow = (spec: InsightQuerySpec | undefined) =>
  !!spec?.formulas.some(({ expression }) => {
    const parsed = parseFormula(expression, spec.events.length)
    return 'node' in parsed && rowsRead(parsed.node).some(row => spec.events[row].hidden)
  })

// Adding the first formula hides every row, and removing the last shows them all again. Removing a row re-letters the
// formulas, so each keeps reading the rows it did.
export const useFormulas = (
  initial: readonly FormulaEntry[],
  filtersAtom: PrimitiveAtom<EventFilterEntry[]>,
  isTrends = true,
) => {
  const [formulas, setFormulas] = useState(initial)
  const [entries, setEntries] = useAtom(filtersAtom)
  const count = formulas.length

  const rowIds = entries.map(entry => entry.id)
  const [lastRowIds, setLastRowIds] = useState(rowIds)
  // Other query types can keep placeholders. Recheck the formulas once their Trends rows are back.
  if (isTrends && rowIds.join() !== lastRowIds.join()) {
    setLastRowIds(rowIds)
    const removed = lastRowIds.flatMap((id, index) => (rowIds.includes(id) ? [] : [index]))
    if (removed.length > 0) {
      setFormulas(prev => prev.map(formula => ({ ...formula, expression: withoutRows(formula.expression, removed) })))
    }
  }

  const add = useCallback(() => {
    if (count >= MAX_FORMULAS) return
    if (count === 0) setEntries(prev => prev.map(entry => ({ ...entry, hidden: true })))
    setFormulas(prev => [...prev, createFormula()])
  }, [count, setEntries])

  const remove = useCallback(
    (id: string) => {
      if (count === 1) setEntries(prev => prev.map(({ hidden: _, ...entry }) => entry))
      setFormulas(prev => prev.filter(formula => formula.id !== id))
    },
    [count, setEntries],
  )

  const update = useCallback((id: string, patch: Partial<WrittenFormula>) => {
    setFormulas(prev => prev.map(formula => (formula.id === id ? { ...formula, ...patch } : formula)))
  }, [])

  return { formulas, add, remove, update }
}

export type FormulasController = ReturnType<typeof useFormulas>
