import { readFileSync } from 'node:fs'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { vi } from 'vitest'

// happy-dom loads no file and fires an error at every tag that names one. Only a test's own failures may reach the script.
;(window as unknown as HappyDOMWindow).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true

// The real recovery script and message from index.html, which work when none of the app does.
const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
const script = [...page.scripts].find(({ text }) => text.includes('startup-failed'))?.text ?? ''

export const STARTUP_BODY = page.body.innerHTML

// happy-dom lays nothing out, so it has no offsetParent: null for what isn't on the page, or is in a hidden part of it.
Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
  configurable: true,
  get(this: HTMLElement) {
    return this.isConnected && !this.closest('[style*="display: none"]') ? document.body : null
  },
})

// Returns what takes its listeners off again.
export const runStartupScript = () => {
  const listening = [document, window].map(target => ({ target, listen: vi.spyOn(target, 'addEventListener') }))
  new Function(script)()
  const added = listening.map(({ target, listen }) => ({ target, calls: [...listen.mock.calls] }))
  for (const { listen } of listening) listen.mockRestore()
  return () => {
    for (const { target, calls } of added) {
      for (const [type, listener, options] of calls) target.removeEventListener(type, listener, options)
    }
  }
}

// What a host sends for a file it lacks, the app's page, and for one it has.
export const wrongAnswer = () =>
  new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
export const rightAnswer = () => new Response('', { headers: { 'content-type': 'application/javascript' } })
