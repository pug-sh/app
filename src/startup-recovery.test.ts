import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rightAnswer, runStartupScript, STARTUP_BODY, wrongAnswer } from './test/startup-script'

// The tags a build adds to the head of index.html.
const built = (entry: string) =>
  `<script type="module" src="/assets/${entry}"></script><link rel="modulepreload" href="/assets/vendor-b2.js">`

const { origin } = window.location
const ask = vi.fn<typeof fetch>()
const reload = vi.fn()
const message = () => document.getElementById('startup-failed')
const fail = (selector: string) => document.querySelector(selector)?.dispatchEvent(new Event('error'))
// Each failure is a page of its own, loaded by the reload before it: only sessionStorage carries over.
const failToStart = async (ms = 0) => {
  document.body.innerHTML = STARTUP_BODY
  fail('script[src^="/assets/"]')
  await vi.advanceTimersByTimeAsync(ms)
}

describe('the startup recovery script', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.head.innerHTML = built('index-a1.js')
    ask.mockReset().mockImplementation(async () => wrongAnswer())
    vi.stubGlobal('fetch', ask)
    reload.mockReset()
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    return runStartupScript()
  })

  afterEach(() => {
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
      ['/assets/vendor-b2.js', 'reload'],
    ])
    expect(reload).toHaveBeenCalledOnce()
    expect(message()?.hidden).toBe(true)
  })

  it('takes a 404 as a wrong answer too', async () => {
    ask.mockImplementation(async (_, init) => (init?.cache ? rightAnswer() : new Response('', { status: 404 })))
    await failToStart()
    expect(ask.mock.calls.filter(([, init]) => init?.cache === 'reload')).toHaveLength(2)
  })

  // A page kept from before a deploy names files that are gone for good: only a new page helps.
  it.each([
    ['answers wrongly', async () => wrongAnswer(), [0, 1, 4, 9, 16]],
    ['gives no answer', async () => Promise.reject(new TypeError('Failed to fetch')), [0, 1, 4, 9, 16]],
    // With no wait all five would be gone while the servers still differ.
    ['has every file', async () => rightAnswer(), [0, 1, 2, 5, 8]],
  ])('waits longer before each reload while the host %s, and stops after five', async (_, answer, waits) => {
    ask.mockImplementation(answer)
    for (const [reloads, seconds] of waits.entries()) {
      await failToStart(Math.max(0, seconds * 1000 - 1))
      expect(reload).toHaveBeenCalledTimes(seconds ? reloads : 1)
      expect(message()?.hidden).toBe(seconds === 0)
      await vi.advanceTimersByTimeAsync(1)
      expect(reload).toHaveBeenCalledTimes(reloads + 1)
    }

    await failToStart(60_000)
    expect(reload).toHaveBeenCalledTimes(5)
    expect(message()?.hidden).toBe(false)
  })

  it('reloads within a second of the last file arriving', async () => {
    for (let i = 0; i < 3; i++) await failToStart(60_000)
    await failToStart(5_500)
    expect(reload).toHaveBeenCalledTimes(3)
    ask.mockImplementation(async () => rightAnswer())
    await vi.advanceTimersByTimeAsync(500)
    expect(reload).toHaveBeenCalledTimes(4)
  })

  it('has every reload again for the next deploy', async () => {
    for (let i = 0; i < 3; i++) await failToStart(60_000)
    document.head.innerHTML = built('index-z9.js')
    await failToStart()
    expect(reload).toHaveBeenCalledTimes(4)
  })

  // Without this a refresh by hand only brings back the browser's stored answer.
  it('has every reload again once someone refreshes after it gave up', async () => {
    for (let i = 0; i < 6; i++) await failToStart(60_000)
    expect(reload).toHaveBeenCalledTimes(5)
    await failToStart()
    expect(reload).toHaveBeenCalledTimes(6)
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

  // The app runs without it, only bare.
  it('reloads for the stylesheet too', async () => {
    document.head.innerHTML += '<link rel="stylesheet" href="/assets/index-c3.css">'
    fail('link[rel="stylesheet"]')
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([
    // lazyWithRetry sees to a page's own files, whose addresses Vite writes in full.
    ["a page's own script", `<link rel="modulepreload" href="${origin}/assets/page-d4.js">`],
    ["a page's own stylesheet", `<link rel="stylesheet" href="${origin}/assets/page-d4.css">`],
    ['an image', '<img src="/assets/photo-e5.png">'],
    ["the dev server's script", '<script type="module" src="/src/other.tsx"></script>'],
  ])('leaves %s alone', async (_, html) => {
    document.body.innerHTML = `<div id="other">${html}</div>`
    fail('#other > *')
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
