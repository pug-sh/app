import { act, renderHook } from '@testing-library/react'
import { atom, createStore, Provider } from 'jotai'
import { type ReactNode, useState } from 'react'
import { expect, it } from 'vitest'
import { InsightType, RetentionMeasure } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { rowsFor } from './event-rows'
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

// A trend's formula after another type of chart had its rows. Each switch changes the rows and the type in one go, as on
// Insights.
const throughType = (other: InsightType, expression: string, rows: EventFilterEntry[]) => {
  const entries = atom(rows)
  const store = createStore()
  const { result } = renderHook(
    () => {
      const [type, setType] = useState(InsightType.TRENDS)
      return { type, setType, ...useFormulas([createFormula(expression)], entries, type === InsightType.TRENDS) }
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
    },
  )
  const switchTo = (next: InsightType) =>
    act(() => {
      store.set(entries, prev => rowsFor(next, prev, result.current.type))
      result.current.setType(next)
    })
  switchTo(other)
  const between = store.get(entries).map(entry => entry.kind)
  switchTo(InsightType.TRENDS)
  return { between, after: result.current.formulas[0].expression }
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

it('keeps its letters when another type of chart had one more row for a while', () => {
  // A retention that adds up needs two: the first waits for its event, and is gone again on a trend. B has no row yet.
  const purchase = createEntry('purchase', { retentionMeasure: RetentionMeasure.PER_PERSON })
  expect(throughType(InsightType.RETENTION, 'A / B', [purchase])).toEqual({ between: ['', 'purchase'], after: 'A / B' })
})

it('follows its rows when another type of chart put them in another order', () => {
  // A retention has the event that it adds up second.
  const rows = [createEntry('purchase', { retentionMeasure: RetentionMeasure.PER_PERSON }), createEntry('signup')]
  expect(throughType(InsightType.RETENTION, 'A / B', rows)).toEqual({ between: ['signup', 'purchase'], after: 'B / A' })
})

it('re-letters its formulas when another type of chart took a row away', () => {
  const rows = ['', 'signup', 'purchase'].map(kind => createEntry(kind))
  expect(throughType(InsightType.FUNNEL, 'C / B', rows)).toEqual({ between: ['signup', 'purchase'], after: 'B / A' })
})

it('adds no formula past the cap', () => {
  const { result } = mount([], 'visit')
  for (let i = 0; i <= MAX_FORMULAS; i++) act(() => result.current.add())
  expect(result.current.formulas).toHaveLength(MAX_FORMULAS)
})
