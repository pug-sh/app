import { vi } from 'vitest'

// happy-dom's IntersectionObserver never reports, so the Overview's lower tiles are never built there. This one reports
// every element as on screen from the moment it is watched.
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
