import { act, render, screen } from '@testing-library/react'
import { atom, createStore, Provider, useAtomValue } from 'jotai'
import { Suspense, startTransition, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { lazyWithRetry } from './lazy'

describe('lazyWithRetry', () => {
  it.each(['preload', 'prefetch'] as const)('renders without the fallback after a %s', async load => {
    const Page = lazyWithRetry(() => Promise.resolve({ default: () => <p>page</p> }))
    await Page[load]()

    render(
      <Suspense fallback={<p>loading</p>}>
        <Page />
      </Suspense>,
    )

    expect(screen.getByText('page')).toBeTruthy()
  })

  // Pins React.lazy over use(): a pending use() promise makes a sync act() hold back the whole tree, and
  // theme-applier and auth-canvas render App under sync act.
  it('lets a sync act commit the rest of the tree while its chunk loads', () => {
    const countAtom = atom(0)
    const Count = () => <p>count {useAtomValue(countAtom)}</p>
    const Page = lazyWithRetry(() => new Promise(() => {}))
    const store = createStore()
    render(
      <Provider store={store}>
        <Count />
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      </Provider>,
    )

    act(() => store.set(countAtom, 1))

    expect(screen.getByText('count 1')).toBeTruthy()
  })

  // No act() here: it renders synchronously, and only a concurrent render commits <Lazy> resolved in place.
  it('keeps a page mounted when its chunk lands during a concurrent render', async () => {
    let mounts = 0
    const Mounted = () => {
      useEffect(() => {
        mounts++
      }, [])
      return <p>page</p>
    }
    const Page = lazyWithRetry(() => Promise.resolve({ default: Mounted }))
    const container = document.createElement('div')
    const root = createRoot(container)
    const show = (label: string) =>
      startTransition(() =>
        root.render(
          <Suspense fallback={null}>
            <Page />
            {label}
          </Suspense>,
        ),
      )

    show('first')
    await vi.waitFor(() => expect(container.textContent).toBe('pagefirst'))
    show('second')
    await vi.waitFor(() => expect(container.textContent).toBe('pagesecond'))
    root.unmount()

    expect(mounts).toBe(1)
  })

  it.each([
    'Unable to preload CSS for /assets/vendor-maplibre.css',
    // Safari's, for a script.
    'Importing a module script failed.',
  ])('reloads when a chunk fails with "%s"', async message => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Page = lazyWithRetry(() => Promise.reject(new Error(message)))

    void Page.preload()

    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('reloads for a failed prefetch only once its page opens', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const loader = vi.fn(() => Promise.reject(new Error('Unable to preload CSS for /assets/page.css')))
    const Page = lazyWithRetry(loader, 'prefetched')

    await Page.prefetch()
    expect(reload).not.toHaveBeenCalled()

    render(
      <Suspense fallback={null}>
        <Page />
      </Suspense>,
    )
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
    expect(loader).toHaveBeenCalledOnce()
  })

  // Its page then renders without a preload, so nothing else would clear the count.
  it('gives a later load every retry again once a prefetch works', async () => {
    sessionStorage.setItem('chunk-retry:retried', '1')
    await lazyWithRetry(() => Promise.resolve({ default: () => null }), 'retried').prefetch()
    expect(sessionStorage.getItem('chunk-retry:retried')).toBeNull()
  })
})
