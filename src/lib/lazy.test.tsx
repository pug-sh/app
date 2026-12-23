import { createClient } from '@connectrpc/connect'
import { act, render, screen } from '@testing-library/react'
import { atom, createStore, getDefaultStore, Provider, useAtomValue } from 'jotai'
import { Component, type ComponentType, type ReactNode, Suspense, startTransition, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthService } from '@/api/genproto/public/auth/v1/auth_pb'
import { publicTransportAtom } from '@/network/transport'
import { rightAnswer, runStartupScript, wrongAnswer } from '@/test/startup-script'
import { lazyWithRetry } from './lazy'

const reportError = vi.hoisted(() => vi.fn())
vi.mock('@/analytics/sentry', () => ({ reportError }))

const MESSAGE = 'Failed to load page. Please refresh.'
const reload = vi.fn()

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
const open = (load: () => Promise<{ default: ComponentType }> = gone) => {
  const Part = lazyWithRetry(load)
  return render(
    <Suspense fallback={<p>loading</p>}>
      <Part />
    </Suspense>,
  )
}
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const keep = (event: Event) => event.stopPropagation()
// How often the tab has reloaded for missing files. After five it waits up to nine seconds for them.
const afterReloads = (count: number) => sessionStorage.setItem('chunk-retry', JSON.stringify([count, Date.now()]))

// Vite links a page's scripts in the head before it imports them, by their full addresses.
const linkedByVite = (...names: string[]) =>
  names.map(name => `<link rel="modulepreload" href="${window.location.origin}/assets/${name}.js">`).join('')

describe('lazyWithRetry', () => {
  let leave = () => {}
  beforeEach(() => {
    vi.stubEnv('PROD', true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(window.location, 'reload').mockImplementation(reload.mockReset())
    reportError.mockReset()
    leave = runStartupScript()
  })
  afterEach(() => {
    leave()
    document.head.innerHTML = ''
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders without the fallback after a prefetch', async () => {
    const Page = lazyWithRetry(() => Promise.resolve({ default: () => <p>page</p> }))
    await Page.prefetch()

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
    open(() => Promise.reject(new Error(message)))
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
  })

  // A hard reload doesn't reach a script loaded after the start: the browser gives its stored answer again.
  it('replaces the wrong answers the browser stored before it reloads', async () => {
    const order: string[] = []
    reload.mockImplementation(() => void order.push('reload'))
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      order.push([new URL(url).pathname, init?.cache].filter(Boolean).join(' '))
      return url.includes('page-a1') && !init?.cache ? wrongAnswer() : rightAnswer()
    })
    document.head.innerHTML = linkedByVite('page-a1', 'vendor-b2')

    open()

    await vi.waitFor(() => expect(order).toContain('reload'))
    expect(order).toEqual(['/assets/page-a1.js', '/assets/vendor-b2.js', '/assets/page-a1.js reload', 'reload'])
  })

  it('says so after two seconds, and still reloads once the files are there', async () => {
    vi.useFakeTimers()
    document.head.innerHTML = linkedByVite('page-a1')
    afterReloads(5)
    open()
    await pass(1_999)
    expect(screen.queryByText(MESSAGE)).toBeNull()
    await pass(1)
    expect(screen.getByText(MESSAGE)).toBeTruthy()

    await pass(6_000)
    expect(reload).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', async () => rightAnswer())
    await pass(1_000)
    expect(reload).toHaveBeenCalledOnce()
  })

  // Whatever they did would be lost, or they are on another page by now.
  describe.each([
    ['click', () => document.body.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))],
    ['input', () => document.body.dispatchEvent(new InputEvent('input', { bubbles: true }))],
    ['popstate', () => window.dispatchEvent(new PopStateEvent('popstate'))],
  ])('once there was a %s', (type, happen) => {
    // Many a component keeps its events to itself.
    beforeEach(() => document.body.addEventListener(type, keep))
    afterEach(() => document.body.removeEventListener(type, keep))

    it('leaves the page alone', async () => {
      vi.useFakeTimers()
      afterReloads(5)
      open()
      await pass(1_000)
      happen()
      await pass(60_000)
      expect(reload).not.toHaveBeenCalled()
      expect(screen.getByText(MESSAGE)).toBeTruthy()
      // Nothing failed for good, and they may never have seen the message.
      expect(reportError).not.toHaveBeenCalled()
    })

    it('leaves the page alone when that came before the file turned out to be missing', async () => {
      vi.useFakeTimers()
      let fail = () => {}
      open(() => new Promise((_, reject) => (fail = () => reject(new Error('Importing a module script failed.')))))
      await pass(1_000)
      happen()
      fail()
      await pass(60_000)
      expect(reload).not.toHaveBeenCalled()
    })

    it('still reloads for what that opened', async () => {
      vi.useFakeTimers()
      afterReloads(5)
      const { unmount } = open()
      await pass(1_000)
      happen()
      unmount()
      open()
      await pass(60_000)
      expect(reload).toHaveBeenCalledOnce()
    })
  })

  it('takes a double click on its link for one', async () => {
    vi.useFakeTimers()
    window.dispatchEvent(new MouseEvent('click', { detail: 1 }))
    open()
    window.dispatchEvent(new MouseEvent('click', { detail: 2 }))
    await pass(0)
    expect(reload).toHaveBeenCalledOnce()
  })

  // A token refresh cut short twice ends the session, and a sign-in link works once.
  it.each([
    ['then reloads', false],
    ['and leaves the page alone if there was a click meanwhile', true],
  ])('waits for the server to answer a change, %s', async (_, clicked) => {
    vi.useFakeTimers()
    let answer = () => {}
    vi.stubGlobal('fetch', (url: string) => {
      if (url.includes('/assets/')) return Promise.resolve(rightAnswer())
      return new Promise(resolve => {
        answer = () => resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }))
      })
    })
    const change = createClient(AuthService, getDefaultStore().get(publicTransportAtom)).signOut({ refreshToken: 't' })
    open()
    await pass(30_000)
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByText(MESSAGE)).toBeTruthy()

    if (clicked) document.body.click()
    answer()
    await change
    await pass(60_000)
    expect(reload).toHaveBeenCalledTimes(clicked ? 0 : 1)
  })

  // It would leave the browser's own error page in place of the app.
  it('never reloads offline', async () => {
    vi.useFakeTimers()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    open()
    await pass(60_000)
    expect(screen.getByText(MESSAGE)).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('says so, and reports it, once eight reloads did not help', async () => {
    vi.useFakeTimers()
    for (let i = 1; i <= 8; i++) {
      leave()
      leave = runStartupScript()
      open().unmount()
      await pass(16_000)
      expect(reload).toHaveBeenCalledTimes(i)
      expect(reportError).not.toHaveBeenCalled()
    }

    leave()
    leave = runStartupScript()
    open()
    await pass(0)
    expect(screen.getByText(MESSAGE)).toBeTruthy()
    expect(reload).toHaveBeenCalledTimes(8)
    expect(reportError).toHaveBeenCalledOnce()
  })

  // The app starts without its styles once it gave up on them, and then asks for the page.
  it('stops after eight reloads when the stylesheet is gone for good too', async () => {
    vi.useFakeTimers()
    let pages = 0
    do {
      leave()
      document.head.innerHTML = '<link rel="stylesheet" href="/assets/index-c3.css">'
      document.body.innerHTML = '<div id="startup-failed" hidden></div>'
      leave = runStartupScript()
      void window.stylesheetReady?.then(() => void open())
      document.querySelector('link')?.dispatchEvent(new Event('error'))
      await pass(60_000)
      pages++
    } while (reload.mock.calls.length === pages && pages < 30)

    expect(reload).toHaveBeenCalledTimes(8)
  })

  it.each([
    // A reload would clear what the dev server says is wrong with it.
    ['on the dev server', () => vi.stubEnv('PROD', false)],
    ["where a Content-Security-Policy refuses index.html's script", () => delete window.reloadWhenFilesArrive],
  ])('only says so %s', async (_, prepare) => {
    prepare()
    open()

    expect(await screen.findByText(MESSAGE)).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves any other error to the error boundary', async () => {
    class Boundary extends Component<{ children: ReactNode }> {
      state = { message: '' }
      static getDerivedStateFromError = ({ message }: Error) => ({ message })
      render = () => this.state.message || this.props.children
    }
    const Page = lazyWithRetry(() => Promise.reject(new Error('module threw')))
    render(
      <Boundary>
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      </Boundary>,
    )

    expect(await screen.findByText('module threw')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads for a failed prefetch only once its page opens', async () => {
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
