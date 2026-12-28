import { act, renderHook } from '@testing-library/react'
import { atom, createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { expect, it } from 'vitest'
import { createEntry } from '@/hooks/use-event-filters'
import { MAX_FORMULAS } from './formula'
import { createFormula, useFormulas } from './formula-state'

const mount = (formulas: string[], ...kinds: string[]) => {
  const entries = atom(kinds.map(kind => createEntry(kind)))
  const store = createStore()
  const { result } = renderHook(
    () =>
      useFormulas(
        formulas.map(expression => createFormula(expression)),
        entries,
      ),
    {
      wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
    },
  )
  return { result, store, entries }
}

it('hides every event with the first formula, and shows them again once the last is gone', () => {
  const entries = atom([createEntry('visit'), createEntry('signup')])
  const store = createStore()
  const { result } = renderHook(() => useFormulas([], entries), {
    wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
  })
  const hidden = () => store.get(entries).map(entry => entry.hidden === true)

  act(() => result.current.add())
  expect(hidden()).toEqual([true, true])
  act(() => store.set(entries, prev => [{ ...prev[0], hidden: false }, prev[1]]))
  act(() => result.current.add())
  expect(hidden()).toEqual([false, true])

  const [first, second] = result.current.formulas
  act(() => result.current.remove(first.id))
  expect(hidden()).toEqual([false, true])
  act(() => result.current.remove(second.id))
  expect(hidden()).toEqual([false, false])
})

it('re-letters its formulas when a row is removed, so each reads the rows it did', () => {
  const { result, store, entries } = mount(['C / B', 'B / A'], 'visit', 'signup', 'purchase')
  act(() => store.set(entries, prev => prev.slice(1)))
  expect(result.current.formulas.map(formula => formula.expression)).toEqual(['B / A', 'A / ?'])
})

it('keeps the formula letter for an Any event row that survives a chart type switch', () => {
  const entries = atom([createEntry(''), createEntry('signup')])
  const { result, rerender } = renderHook(({ isTrends }) => useFormulas([createFormula('B / A')], entries, isTrends), {
    initialProps: { isTrends: true },
  })
  rerender({ isTrends: false })
  rerender({ isTrends: true })
  expect(result.current.formulas[0].expression).toBe('B / A')
})

it('adds no formula past the cap', () => {
  const { result } = mount([], 'visit')
  for (let i = 0; i <= MAX_FORMULAS; i++) act(() => result.current.add())
  expect(result.current.formulas).toHaveLength(MAX_FORMULAS)
})
