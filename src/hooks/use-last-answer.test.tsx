import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Profiler } from 'react'
import { flushSync } from 'react-dom'
import { expect, it } from 'vitest'
import { useLastAnswer } from './use-last-answer'

const visit = (store = createStore()) => {
  let list = {} as ReturnType<typeof useLastAnswer<string>>
  const drawn: (string[] | null)[] = []
  const List = () => {
    list = useLastAnswer<string>('list', 'q')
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
    act(() => list.setAnswer({ query: 'q', rows, nextToken: 'page 2', updated: new Date() }))
  const loadMore = (...rows: string[]) =>
    act(() => list.setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...rows], nextToken: 'page 3' }))
  return { store, unmount, load, loadMore, drawn, list: () => list }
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
