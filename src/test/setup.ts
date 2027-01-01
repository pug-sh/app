import { cleanup, configure, getConfig } from '@testing-library/react'
import { Storage } from 'happy-dom'
import { getDefaultStore } from 'jotai'
import { afterEach } from 'vitest'
import { keptPagesAtom } from '@/data/kept-pages.atoms'
import { lastAnswersAtom } from '@/hooks/use-last-answer'

// Node 25 defines its own `localStorage`/`sessionStorage` globals, and they're inert without
// --localstorage-file: every method is undefined and touching one only warns. That's enough to beat
// happy-dom to the name, because vitest only copies a window key onto globalThis when nothing already
// holds it, so the environment silently hands tests a storage that can't store. Install happy-dom's
// real Storage over the stub. The app requires both (main.tsx refuses to boot without them), so both.
for (const key of ['localStorage', 'sessionStorage']) {
  Object.defineProperty(globalThis, key, { value: new Storage(), configurable: true, writable: true })
}

// No test reaches the network. The theme pickers ask themes.pug.sh for its catalog when they mount, and
// happy-dom's fetch is a real HTTP client, so a test that wants an answer stubs fetch itself
// (vi.stubGlobal, or serveByUrl in src/test/serve.ts). vi.unstubAllGlobals puts this one back.
Object.defineProperty(globalThis, 'fetch', {
  value: () => Promise.reject(new TypeError('fetch isn’t stubbed in this test')),
  configurable: true,
  writable: true,
})

// The spec marks a cancelled animation's finished promise as handled and happy-dom doesn't, so every animation Motion
// cancels (the y axis fades labels on each data change) fails the run. The node-environment files have no Animation.
if (typeof Animation !== 'undefined') {
  const cancelAnimation = Animation.prototype.cancel
  Animation.prototype.cancel = function (this: Animation) {
    this.finished.catch(() => {})
    cancelAnimation.call(this)
  }

  // Setting startTime on an idle animation plays it, per spec; happy-dom only stores it. Motion starts its WAAPI
  // animations that way since 14.7, so an exiting label's animation would never finish and never unmount.
  class StartableAnimation extends Animation {
    constructor(...args: ConstructorParameters<typeof Animation>) {
      super(...args)
      let start = this.startTime
      let starting = false
      Object.defineProperty(this, 'startTime', {
        get: () => start,
        set: (value: CSSNumberish | null) => {
          start = value
          const now = this.timeline?.currentTime
          if (starting || value === null || now == null || this.playState === 'running') return
          starting = true
          this.currentTime = (Number(now) - Number(value)) * this.playbackRate
          this.play()
          starting = false
        },
      })
      // happy-dom calls a handler without its `this`, which Motion's onfinish reads.
      let onfinish = this.onfinish
      Object.defineProperty(this, 'onfinish', {
        get: () => onfinish,
        set: (handler: Animation['onfinish']) => {
          onfinish = handler && handler.bind(this)
        },
      })
    }
  }
  globalThis.Animation = StartableAnimation
}

// A wait (`findBy`, `waitFor`) ends with a timer, and React runs the effects of what it has just drawn in the next turn of
// the event loop. On a busy machine the timer comes first, and a click right after the wait reaches nobody: Jotai's
// `useAtom` starts to listen in an effect, as a page does to keys. So a wait lasts until that turn is over.
const nextTurn = globalThis.setImmediate // The real one, whatever timers a test puts in its place.
const { asyncWrapper } = getConfig()
configure({
  asyncWrapper: wait =>
    asyncWrapper(async () => {
      const result = await wait()
      await new Promise(resolve => nextTurn(resolve))
      return result
    }),
})

// Tests import their globals from 'vitest' explicitly (no `globals: true`), which also means RTL's
// automatic teardown never registers: it hooks the global afterEach. Unmount here instead, or a
// test's components stay mounted and keep reacting to the next test's store writes.
afterEach(() => {
  cleanup()
  // Tests without a Provider share this store, and a page keeps its last rows in it for a return visit, and how it was left.
  getDefaultStore().set(lastAnswersAtom, {})
  getDefaultStore().set(keptPagesAtom, {})
  localStorage.clear()
  sessionStorage.clear()
})
