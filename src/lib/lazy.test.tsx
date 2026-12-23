import { act, render, screen } from '@testing-library/react'
import { atom, createStore, Provider, useAtomValue } from 'jotai'
import { Suspense, startTransition, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rightAnswer, runStartupScript, wrongAnswer } from '@/test/startup-script'
import { lazyWithRetry } from './lazy'

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
// Vite links a page's scripts in the head before it imports them, by their full addresses.
const linkedByVite = (...names: string[]) =>
  names.map(name => `<link rel="modulepreload" href="${window.location.origin}/assets/${name}.js">`).join('')

describe('lazyWithRetry', () => {
  beforeEach(runStartupScript)
  afterEach(() => {
    document.head.innerHTML = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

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
    // Safari's, for a script the host has no answer to, and for one it answers with a page.
    'Importing a module script failed.',
    "'text/html' is not a valid JavaScript MIME type for module script '/assets/page.js'.",
  ])('reloads when a chunk fails with "%s"', async message => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Page = lazyWithRetry(() => Promise.reject(new Error(message)))

    void Page.preload()

    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
  })

  // A hard reload doesn't reach a script loaded after the start: the browser gives its stored answer again.
  it('replaces the wrong answers the browser stored before it reloads', async () => {
    const order: string[] = []
    vi.spyOn(window.location, 'reload').mockImplementation(() => void order.push('reload'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      order.push([new URL(url).pathname, init?.cache].filter(Boolean).join(' '))
      return url.includes('page-a1') && !init?.cache ? wrongAnswer() : rightAnswer()
    })
    document.head.innerHTML = linkedByVite('page-a1', 'vendor-b2')

    void lazyWithRetry(gone).preload()

    await vi.waitFor(() => expect(order).toContain('reload'))
    expect(order).toEqual(['/assets/page-a1.js', '/assets/vendor-b2.js', '/assets/page-a1.js reload', 'reload'])
  })

  // Later it would throw away what they had typed there.
  it('reloads at once on the page someone opens while it waits', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', async () => wrongAnswer())
    document.head.innerHTML = linkedByVite('page-a1')
    sessionStorage.setItem('chunk-retry:left', '4')

    void lazyWithRetry(gone, 'left').preload()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reload).not.toHaveBeenCalled()
    window.history.pushState(null, '', '/elsewhere')
    await vi.advanceTimersByTimeAsync(1_000)

    expect(reload).toHaveBeenCalledOnce()
  })

  it('says so once five reloads did not help', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let i = 1; i <= 5; i++) {
      void lazyWithRetry(gone, 'gone').preload()
      await vi.advanceTimersByTimeAsync(16_000)
      expect(reload).toHaveBeenCalledTimes(i)
    }

    const { default: Failed } = await lazyWithRetry(gone, 'gone').preload()
    render(<Failed />)

    expect(screen.getByText('Failed to load page. Please refresh.')).toBeTruthy()
    expect(reload).toHaveBeenCalledTimes(5)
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
