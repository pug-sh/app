import { act, render, screen } from '@testing-library/react'
import { atom, createStore, Provider, useAtomValue } from 'jotai'
import { type ComponentType, Suspense, startTransition, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportError } from '@/analytics/sentry'
import { rightAnswer, runStartupScript, wrongAnswer } from '@/test/startup-script'
import { lazyWithRetry } from './lazy'

vi.mock('@/analytics/sentry', () => ({ reportError: vi.fn() }))

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
// Vite links a page's scripts in the head before it imports them, by their full addresses.
const linkedByVite = (...names: string[]) =>
  names.map(name => `<link rel="modulepreload" href="${window.location.origin}/assets/${name}.js">`).join('')

describe('lazyWithRetry', () => {
  beforeEach(() => {
    vi.stubEnv('PROD', true)
    runStartupScript()
  })
  afterEach(() => {
    document.head.innerHTML = ''
    vi.unstubAllEnvs()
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
  it('reloads at once on the page someone opens while it waits, even for a stalled request', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    document.head.innerHTML = linkedByVite('page-a1')

    void lazyWithRetry(gone).preload()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reload).not.toHaveBeenCalled()
    window.history.pushState(null, '', '/elsewhere')
    await vi.advanceTimersByTimeAsync(100)

    expect(reload).toHaveBeenCalledOnce()
  })

  it('says so once eight reloads did not help', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let i = 1; i <= 8; i++) {
      runStartupScript()
      void lazyWithRetry(gone).preload()
      await vi.advanceTimersByTimeAsync(16_000)
      expect(reload).toHaveBeenCalledTimes(i)
    }

    runStartupScript()
    const { default: Failed } = await lazyWithRetry(gone).preload()
    render(<Failed />)

    expect(screen.getByText('Failed to load page. Please refresh.')).toBeTruthy()
    expect(reload).toHaveBeenCalledTimes(8)
  })

  // A late reload waits up to sixteen, and a skeleton doesn't say that anything is wrong.
  it('says so after two seconds, and still reloads', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sessionStorage.setItem('chunk-retry', JSON.stringify([7, Date.now()]))
    const said = vi.fn()

    void lazyWithRetry(gone).preload().then(said)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(said).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(said).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(14_000)

    expect(reload).toHaveBeenCalledOnce()
    expect(reportError).not.toHaveBeenCalled()
  })

  // Unsaved changes make the browser ask first.
  it('reports every page that failed once someone calls the reload off', async () => {
    vi.useFakeTimers()
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const failed: ComponentType[] = []
    const open = () =>
      void lazyWithRetry(gone)
        .preload()
        .then(page => failed.push(page.default))

    open()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reload).toHaveBeenCalledOnce()
    open()
    // Nothing to report while the reload can still come.
    await vi.advanceTimersByTimeAsync(8_000)
    expect(reportError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reportError).toHaveBeenCalledTimes(2)
    for (const Failed of failed) render(<Failed />)

    expect(screen.getAllByText('Failed to load page. Please refresh.')).toHaveLength(2)
  })

  // A reload would clear what the dev server says is wrong with it.
  it('never reloads for a page the dev server could not compile', async () => {
    vi.stubEnv('PROD', false)
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const { default: Failed } = await lazyWithRetry(gone).preload()
    render(<Failed />)

    expect(screen.getByText('Failed to load page. Please refresh.')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads for a failed prefetch only once its page opens', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const loader = vi.fn(() => Promise.reject(new Error('Unable to preload CSS for /assets/page.css')))
    const Page = lazyWithRetry(loader)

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
})
