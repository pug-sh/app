import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Profiler, useState } from 'react'
import { flushSync } from 'react-dom'
import { expect, it } from 'vitest'
import { useLastAnswer } from './use-last-answer'

const DATES = { from: new Date(2026, 4, 19), to: new Date(2026, 4, 20) }

const visit = (store = createStore()) => {
  let list = {} as ReturnType<typeof useLastAnswer<string>>
  let setQuery: (query: string) => void = () => {}
  const drawn: (string[] | null)[] = []
  const List = () => {
    const [query, set] = useState('q')
    setQuery = set
    list = useLastAnswer<string>('list', query)
    return null
  }
  const { unmount } = flushSync(() =>
    render(
      <Provider store={store}>
        <Profiler id="list" onRender={() => drawn.push(list.rows)}>
          <List />
        </Profiler>
      </Provider>,
    ),
  )
  const load = (...rows: string[]) =>
    act(() => list.setAnswer({ query: 'q', dates: DATES, rows, nextToken: 'page 2', updated: new Date() }))
  const loadMore = (...rows: string[]) =>
    act(() => list.setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...rows], nextToken: 'page 3' }))
  const ask = (query: string) => act(() => setQuery(query))
  return { store, unmount, load, loadMore, ask, drawn, list: () => list }
}

// The first commit is what the click that opened the page waits for, and a hundred rows in it held one up for seconds.
it('draws the rows it kept in a commit of their own, after the page', () => {
  const { store, unmount, load } = visit()
  load('ana')
  unmount()
  expect(visit(store).drawn).toEqual([null, ['ana']])
})

// React finishes a deferred draw before it turns to an update, so a fast answer showed after both lists were drawn.
it('draws an answer at once when it lands before the rows it kept are up', () => {
  const { store, unmount, load } = visit()
  load('ana')
  unmount()

  act(() => {
    const back = visit(store)
    expect(back.list().rows).toBeNull()
    back.load('bo')
    expect(back.list().rows).toEqual(['bo'])
  })
})

it('comes back to the first page and its token, however far Load more went', () => {
  const { store, unmount, load, loadMore, list } = visit()
  load('ana')
  loadMore('bo')
  expect(list().rows).toEqual(['ana', 'bo'])
  unmount()

  const back = visit(store).list()
  expect(back.rows).toEqual(['ana'])
  expect(back.nextToken).toBe('page 2')
})

it('says whether its rows answer the query in force, and by which dates, or are left from the one before', () => {
  const { load, ask, list } = visit()
  const left = { isCurrent: false, dates: undefined }
  const current = { isCurrent: true, dates: DATES }
  expect(list()).toMatchObject({ rows: null, ...left })
  load('ana')
  expect(list()).toMatchObject({ rows: ['ana'], ...current })

  ask('another')
  expect(list()).toMatchObject({ rows: ['ana'], ...left })
  ask('q')
  expect(list()).toMatchObject({ rows: ['ana'], ...current })
})
