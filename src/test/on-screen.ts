import { act } from '@testing-library/react'
import { vi } from 'vitest'

// happy-dom's IntersectionObserver never reports, so what waits for the page to scroll near it is never built there.

// Reports what a test tells it, for whatever is being watched.
export class ScreenObserver {
  static watching = new Set<ScreenObserver>()
  callback: IntersectionObserverCallback
  options?: IntersectionObserverInit

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
  }

  observe() {
    ScreenObserver.watching.add(this)
  }

  disconnect() {
    ScreenObserver.watching.delete(this)
  }

  report(isIntersecting: boolean) {
    act(() => this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver))
  }
}

export const watchScreen = () => {
  ScreenObserver.watching.clear()
  vi.stubGlobal('IntersectionObserver', ScreenObserver)
}

// Reports every element as on screen from the moment it is watched.
export const showEverything = () => {
  class Shown {
    callback: IntersectionObserverCallback

    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback
    }

    observe(target: Element) {
      const box = target.getBoundingClientRect()
      const entry = { target, isIntersecting: true, boundingClientRect: box, intersectionRect: box }
      this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }

    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', Shown)
}
