import { readFileSync } from 'node:fs'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { vi } from 'vitest'

// happy-dom loads no file and fires an error at every tag that names one. Only a test's own failures may reach the script.
;(window as unknown as HappyDOMWindow).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true

// The real recovery script and message from index.html, which work when none of the app does.
const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
const script = [...page.scripts].find(({ text }) => text.includes('startup-failed'))?.text ?? ''

export const STARTUP_BODY = page.body.innerHTML

// Returns what takes its listeners off again.
export const runStartupScript = () => {
  const added = ([document, window] as EventTarget[]).map(target => ({
    target,
    listen: vi.spyOn(target, 'addEventListener'),
  }))
  new Function(script)()
  const removals = added.flatMap(({ target, listen }) => {
    const calls = [...listen.mock.calls]
    listen.mockRestore()
    return calls.map(call => () => target.removeEventListener(...call))
  })
  return () => {
    for (const remove of removals) remove()
  }
}

// What a host sends for a file it lacks, the app's page, and for one it has.
export const wrongAnswer = () =>
  new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
export const rightAnswer = () => new Response('', { headers: { 'content-type': 'application/javascript' } })
