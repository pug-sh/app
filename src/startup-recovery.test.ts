import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rightAnswer, runStartupScript, STARTUP_BODY, wrongAnswer } from './test/startup-script'

// The tags a build adds to the head of index.html.
const built = (entry: string) =>
  `<script type="module" src="/assets/${entry}"></script><link rel="modulepreload" href="/assets/vendor-b2.js"><link rel="stylesheet" href="/assets/index-c3.css">`
const SCRIPT = 'script[src^="/assets/"]'
const STYLESHEET = 'link[rel="stylesheet"]'

const { origin } = window.location
const ask = vi.fn<typeof fetch>()
const reload = vi.fn()
const message = () => document.getElementById('startup-failed')
const send = (type: 'load' | 'error', selector: string) =>
  document.querySelector(selector)?.dispatchEvent(new Event(type))
let leave = () => {}
// Each page is loaded by the reload before it: only the browser's storage carries over.
const openPage = () => {
  leave()
  // Clearing the last page's timers sets the clock back too.
  const now = Date.now()
  vi.clearAllTimers()
  vi.setSystemTime(now)
  document.body.innerHTML = STARTUP_BODY
  leave = runStartupScript()
}
const failToStart = async (ms = 0) => {
  openPage()
  send('error', SCRIPT)
  await vi.advanceTimersByTimeAsync(ms)
}
const typeSomething = () => {
  const field = document.createElement('input')
  document.body.append(field)
  // It goes no further than the field, as when a handler there stops it.
  field.dispatchEvent(new Event('input'))
  return field
}
// Tells whether the page has said that no reload is coming.
const awaitReload = () => {
  const calledOff = vi.fn()
  void window.reloadWhenFilesArrive().then(calledOff)
  return calledOff
}

describe('the startup recovery script', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/')
    document.head.innerHTML = built('index-a1.js')
    ask.mockReset().mockImplementation(async () => wrongAnswer())
    vi.stubGlobal('fetch', ask)
    reload.mockReset()
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    openPage()
  })

  afterEach(() => {
    leave()
    document.head.innerHTML = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('replaces a wrong answer the browser stored, then reloads', async () => {
    ask.mockImplementation(async (url, init) =>
      String(url).includes('vendor') && !init?.cache ? wrongAnswer() : rightAnswer(),
    )
    await failToStart()

    const asked = ask.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, init?.cache])
    expect(asked).toEqual([
      ['/assets/index-a1.js', undefined],
      ['/assets/vendor-b2.js', undefined],
      ['/assets/index-c3.css', undefined],
      ['/assets/vendor-b2.js', 'reload'],
    ])
    expect(reload).toHaveBeenCalledOnce()
    expect(message()?.hidden).toBe(true)
  })

  it('takes a 404 as a wrong answer too', async () => {
    ask.mockImplementation(async (_, init) => (init?.cache ? rightAnswer() : new Response('', { status: 404 })))
    await failToStart()
    expect(ask.mock.calls.filter(([, init]) => init?.cache === 'reload')).toHaveLength(3)
  })

  // A page kept from before a deploy names files that are gone for good: only a new page helps.
  it.each([
    ['answers wrongly', async () => wrongAnswer(), [0, 0, 0, 1, 4, 9, 16, 16]],
    ['gives no answer', async () => Promise.reject(new TypeError('Failed to fetch')), [0, 0, 0, 1, 4, 9, 16, 16]],
    // With no wait all eight would be gone while the servers still differ.
    ['has every file', async () => rightAnswer(), [0, 0, 0, 1, 2, 5, 8, 8]],
  ])('waits longer before each reload while the host %s, and stops after eight', async (_, answer, waits) => {
    ask.mockImplementation(answer)
    for (const [reloads, seconds] of waits.entries()) {
      await failToStart(Math.max(0, seconds * 1000 - 1))
      expect(reload).toHaveBeenCalledTimes(seconds ? reloads : reloads + 1)
      // Most pages are back before anyone could read it.
      expect(message()?.hidden).toBe(seconds <= 2)
      await vi.advanceTimersByTimeAsync(1)
      expect(reload).toHaveBeenCalledTimes(reloads + 1)
    }

    await failToStart(60_000)
    expect(reload).toHaveBeenCalledTimes(8)
    expect(message()?.hidden).toBe(false)
  })

  it('reloads within a second of the last file arriving', async () => {
    for (let i = 0; i < 5; i++) await failToStart(60_000)
    await failToStart(5_500)
    expect(reload).toHaveBeenCalledTimes(5)
    ask.mockImplementation(async () => rightAnswer())
    await vi.advanceTimersByTimeAsync(500)
    expect(reload).toHaveBeenCalledTimes(6)
  })

  it('has every reload again five minutes after the last one', async () => {
    for (let i = 0; i < 6; i++) await failToStart(60_000)
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    await failToStart()
    expect(reload).toHaveBeenCalledTimes(7)
  })

  // Without this a refresh by hand only brings back the browser's stored answer.
  it('has every reload again once someone refreshes after it gave up', async () => {
    for (let i = 0; i < 9; i++) await failToStart(60_000)
    expect(reload).toHaveBeenCalledTimes(8)
    await failToStart()
    expect(reload).toHaveBeenCalledTimes(9)
  })

  it('waits for the whole of a file, or the reload would ask for it again', async () => {
    let finish = () => {}
    const body = new Promise<Blob>(resolve => {
      finish = () => resolve(new Blob())
    })
    ask.mockImplementation(async () => Object.assign(rightAnswer(), { blob: () => body }))
    await failToStart(5_000)
    expect(reload).not.toHaveBeenCalled()
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('takes a file for missing when its request stalls for ten seconds', async () => {
    ask.mockImplementation(() => new Promise(() => {}))
    await failToStart(9_999)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(reload).toHaveBeenCalledOnce()
  })

  // The app runs without it, only bare, and clears its own element when it starts.
  it('reloads for the stylesheet too, and leaves the message up when that never helps', async () => {
    for (let page = 1; page <= 9; page++) {
      openPage()
      send('error', STYLESHEET)
      document.getElementById('root')?.replaceChildren()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(reload).toHaveBeenCalledTimes(Math.min(page, 8))
    }
    expect(message()?.hidden).toBe(false)
  })

  describe.each(['/magic-link?token=t', '/oauth/callback?code=c', '/oauth/callback/connection?code=c'])(
    'at %s',
    address => {
      beforeEach(() => window.history.replaceState(null, '', address))

      // The app runs without the stylesheet, and the link or code works once.
      it('lets the sign-in finish before it reloads for the stylesheet', async () => {
        send('error', STYLESHEET)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(reload).not.toHaveBeenCalled()
        // Its Refresh would cut the sign-in short too.
        expect(message()?.hidden).toBe(true)

        window.history.pushState(null, '', '/overview')
        await vi.advanceTimersByTimeAsync(100)
        expect(reload).toHaveBeenCalledOnce()
      })

      // A callback that failed offers the invite's link.
      it('lets another sign-in it leads to finish too', async () => {
        send('error', STYLESHEET)
        window.history.pushState(null, '', '/magic-link?token=invite')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(reload).not.toHaveBeenCalled()

        window.history.pushState(null, '', '/overview')
        await vi.advanceTimersByTimeAsync(100)
        expect(reload).toHaveBeenCalledOnce()
      })

      it('reloads at once for a script, since no sign-in has begun', async () => {
        send('error', STYLESHEET)
        send('error', SCRIPT)
        await vi.advanceTimersByTimeAsync(0)
        expect(reload).toHaveBeenCalledOnce()
      })
    },
  )

  // With a count for each file, one that loads starts over and gives the other's reloads back.
  it.each<[string, (page: number) => string[]]>([
    ['take turns', page => [page % 2 ? SCRIPT : STYLESHEET]],
    ['fail out of step', page => (page ? [SCRIPT, STYLESHEET] : [STYLESHEET])],
    ['fail together until one of them loads', page => (page < 5 ? [STYLESHEET, SCRIPT] : [SCRIPT])],
  ])('stops after eight reloads when two files %s', async (_, missing) => {
    let pages = 0
    do {
      openPage()
      const failing = missing(pages)
      for (const file of [SCRIPT, STYLESHEET]) if (!failing.includes(file)) send('load', file)
      for (const file of failing) send('error', file)
      await vi.advanceTimersByTimeAsync(60_000)
      pages++
    } while (reload.mock.calls.length === pages && pages < 30)

    expect(reload).toHaveBeenCalledTimes(8)
    expect(message()?.hidden).toBe(false)
  })

  it.each(['getItem', 'setItem'] as const)('only shows the message when %s is refused', async method => {
    const refusal = vi.spyOn(sessionStorage, method).mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    await failToStart(60_000)
    refusal.mockRestore()
    expect(message()?.hidden).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  describe('while a token is refreshed', () => {
    let finish = () => {}
    let fail = () => {}
    beforeEach(() => {
      window.refreshInFlight = new Promise((resolve, reject) => {
        finish = () => resolve('token')
        fail = () => reject(new Error('refused'))
      })
    })
    afterEach(() => {
      window.refreshInFlight = undefined
    })

    // Cut short twice, a refresh ends the session.
    it.each([
      ['succeeds', () => finish()],
      ['fails', () => fail()],
    ])('waits to reload until that %s', async (_, settle) => {
      send('error', SCRIPT)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(reload).not.toHaveBeenCalled()

      settle()
      await vi.advanceTimersByTimeAsync(0)
      expect(reload).toHaveBeenCalledOnce()
    })

    it('leaves alone what someone types on the page they opened meanwhile', async () => {
      const calledOff = awaitReload()
      window.history.pushState(null, '', '/elsewhere')
      await vi.advanceTimersByTimeAsync(5_000)
      typeSomething()

      finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(reload).not.toHaveBeenCalled()
      expect(calledOff).toHaveBeenCalledOnce()
    })
  })

  describe('with something typed before a file failed', () => {
    // The sidebar's file can fail once the page beside it is in use.
    it('leaves it alone while it shows', async () => {
      typeSomething()
      const calledOff = awaitReload()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(reload).not.toHaveBeenCalled()
      expect(calledOff).toHaveBeenCalledOnce()
    })

    // A tab left open over a deploy, whose next page is gone. The page before goes, or stays hidden until that loads.
    it.each<[string, (field: HTMLElement) => void]>([
      ['gone', field => field.remove()],
      ['hidden', field => field.style.setProperty('display', 'none')],
    ])('reloads once it is %s', async (_, leavePage) => {
      const field = typeSomething()
      const calledOff = awaitReload()
      leavePage(field)
      await vi.advanceTimersByTimeAsync(0)
      expect(reload).toHaveBeenCalledOnce()
      expect(calledOff).not.toHaveBeenCalled()
    })
  })

  // The dashboard editor makes the browser ask first when there are unsaved changes.
  it('tells every file that waits when someone called the reload off', async () => {
    await failToStart()
    expect(reload).toHaveBeenCalledOnce()
    const calledOff = awaitReload()
    // The old page lives on for a moment after a reload that nobody calls off.
    await vi.advanceTimersByTimeAsync(9_999)
    expect(calledOff).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(calledOff).toHaveBeenCalledOnce()

    // They said no, so the next one waits for them too.
    const next = awaitReload()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(next).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    // lazyWithRetry sees to a page's own files, whose addresses Vite writes in full.
    ["a page's own script", `<link rel="modulepreload" href="${origin}/assets/page-d4.js">`],
    ["a page's own stylesheet", `<link rel="stylesheet" href="${origin}/assets/page-d4.css">`],
    ['an image', '<img src="/assets/photo-e5.png">'],
    ["the dev server's script", '<script type="module" src="/src/other.tsx"></script>'],
  ])('leaves %s alone', async (_, html) => {
    document.body.innerHTML = `<div id="other">${html}</div>`
    send('error', '#other > *')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ask).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})

// Cloudflare Pages answers a path it has no file for with the nearest 404.html above it, or with index.html and a 200
// when there is none. A browser stores that 200 under the script's name.
describe('the 404 page', () => {
  it('covers the built files, and leaves the addresses of pages to the app', () => {
    expect(existsSync('public/assets/404.html')).toBe(true)
    expect(existsSync('public/404.html')).toBe(false)
  })
})
