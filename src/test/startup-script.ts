import { readFileSync } from 'node:fs'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { vi } from 'vitest'

// happy-dom loads no file and fires an error at every tag that names one. Only a test's own failures may reach the script.
;(window as unknown as HappyDOMWindow).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true

// The real recovery script and message from index.html, which work when none of the app does.
const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
const script = [...page.scripts].find(({ text }) => text.includes('startup-failed'))?.text ?? ''

export const STARTUP_BODY = page.body.innerHTML

type Locks = { request: (name: string, run: () => unknown) => Promise<unknown> }

// Returns what takes its listeners off again. No lock is held unless a test holds one: Node's own answer out of step
// with fake timers.
export const runStartupScript = (locks: Locks | null = { request: async (_, run) => run() }) => {
  const listen = vi.spyOn(document, 'addEventListener')
  new Function('navigator', script)({ locks })
  const added = [...listen.mock.calls]
  listen.mockRestore()
  return () => {
    for (const [type, listener, options] of added) document.removeEventListener(type, listener, options)
  }
}

// What a host sends for a file it lacks, the app's page, and for one it has.
export const wrongAnswer = () =>
  new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
export const rightAnswer = () => new Response('', { headers: { 'content-type': 'application/javascript' } })
