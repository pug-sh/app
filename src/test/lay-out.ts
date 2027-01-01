import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

// happy-dom lays nothing out, and its ResizeObserver never reports.

class SizeObserver {
  static watching = new Set<SizeObserver>()
  report: (entries: []) => void

  constructor(report: (entries: []) => void) {
    this.report = report
  }

  observe() {
    SizeObserver.watching.add(this)
    this.report([])
  }

  disconnect() {
    SizeObserver.watching.delete(this)
  }
}

export const watchedSizes = () => SizeObserver.watching.size

export const giveScreenHeight = (height: number) =>
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(height)

// Makes every element `height` tall on a screen of `screen`, and tells whatever watches an element's size.
export const layOut = (height: number, screen: number) => {
  vi.stubGlobal('ResizeObserver', SizeObserver)
  onTestFinished(() => void vi.unstubAllGlobals())
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height)
  giveScreenHeight(screen)
  act(() => SizeObserver.watching.forEach(observer => observer.report([])))
}

/**
 * Gives every element the size that `sizeOf` says. Call what this gives back once that has changed: it tells whoever
 * watches an element that has another size now, and nobody else, as a browser does.
 */
export const giveSizes = (sizeOf: (element: Element) => { width: number; height: number }) => {
  const textOf = (element: Element) => JSON.stringify(sizeOf(element))
  const observers = new Set<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly seen = new Map<Element, string>()
      constructor(private readonly report: (entries: []) => void) {}
      private readonly look = () => {
        const changed = [...this.seen].filter(([element, size]) => size !== textOf(element))
        for (const [element] of changed) this.seen.set(element, textOf(element))
        if (changed.length > 0) this.report([])
      }
      observe = (element: Element) => {
        this.seen.set(element, JSON.stringify({ width: 0, height: 0 }))
        observers.add(this.look)
        this.look()
      }
      unobserve = (element: Element) => void this.seen.delete(element)
      disconnect = () => void observers.delete(this.look)
    },
  )
  onTestFinished(() => void vi.unstubAllGlobals())
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { width, height } = sizeOf(this)
    return new DOMRect(0, 0, width, height)
  })
  return () => act(() => observers.forEach(look => look()))
}

/** Gives a chart that fits itself to its box this one, at once. `resize` makes it as wide as you say later on. */
export const inBox = (width: number, height = 420) => {
  const reports = new Set<(width: number) => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly tell: (entries: unknown[]) => void) {}
      observe = (target: Element) => {
        const report = (width: number) => this.tell([{ target, contentRect: { width, height } }])
        reports.add(report)
        report(width)
      }
      unobserve = () => {}
      disconnect = () => {}
    },
  )
  onTestFinished(() => void vi.unstubAllGlobals())
  return { resize: (width: number) => act(() => reports.forEach(report => report(width))) }
}

/**
 * As `inBox`, for a chart that scrolls in its box: what this holds is as large as its drawing. Without a height it's as
 * tall. `scrollbar` is how much room a scrollbar takes beside it, as on Windows, wherever there is something to scroll.
 */
export const inScroller = (width: number, height?: number, scrollbar = 0) => {
  let box = width
  const drawn = (element: Element, side: string) =>
    Number(element.querySelector('svg[role="img"]')?.getAttribute(side) ?? 0)
  const heightOf = (element: Element) => height ?? drawn(element, 'height')
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return box + (drawn(this, 'height') > heightOf(this) ? scrollbar : 0)
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heightOf(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heightOf(this) + (drawn(this, 'width') > box ? scrollbar : 0)
  })
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return drawn(this, 'width')
  })
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return drawn(this, 'height')
  })
  const { resize } = inBox(width, height)
  return {
    resize: (width: number) => {
      box = width
      resize(width)
    },
  }
}

// Where a stop of a gradient is: '#000 calc(100% - 28px)' is 372px along one of 400px.
const placeOf = (stop: string, length: number) => {
  const percent = Number(stop.match(/([\d.]+)%/)?.[1] ?? 0)
  const px = Number(stop.match(/(- )?[\d.]+px/)?.[0].replace(/ |px/g, '') ?? 0)
  return (percent / 100) * length + px
}

const shownBy = (gradient: string, along: number, length: number) => {
  const stops = gradient.split(', ').slice(1)
  const shown = stops.map(stop => (stop.startsWith('transparent') ? 0 : 1))
  let from = { shown: shown[0], at: 0 }
  for (const [i, stop] of stops.entries()) {
    const at = Math.max(placeOf(stop, length), from.at)
    if (along < at) return from.shown + ((along - from.at) / (at - from.at)) * (shown[i] - from.shown)
    from = { shown: shown[i], at }
  }
  return from.shown
}

/** How much of an element its mask leaves at a place in it, from 0 to 1. It reads `linear-gradient(to <side>, …)`. */
export const shownAt = ({ style, offsetWidth: width, offsetHeight: height }: HTMLElement, x: number, y: number) => {
  const layers = style.maskImage.split(/(?:^|, )linear-gradient\(to /).slice(1)
  const shown = layers.map(layer => {
    if (layer.startsWith('right')) return shownBy(layer, x, width)
    if (layer.startsWith('left')) return shownBy(layer, width - x, width)
    return layer.startsWith('bottom') ? shownBy(layer, y, height) : shownBy(layer, height - y, height)
  })
  const ways = style.maskComposite.split(', ')
  // The last layer is the one at the back, and each of the others is put together with all that is behind it.
  return shown.reduceRight((behind, own, i) => {
    if (i === shown.length - 1) return own
    return ways[i % ways.length] === 'intersect' ? own * behind : 1 - (1 - own) * (1 - behind)
  }, 1)
}

/** The sides at which what an element holds fades out. */
export const fadedSides = (element: HTMLElement) => {
  const { clientWidth: width, clientHeight: height } = element
  const sides = { left: [0, height / 2], right: [width, height / 2], top: [width / 2, 0], bottom: [width / 2, height] }
  return Object.entries(sides).flatMap(([side, [x, y]]) => (shownAt(element, x, y) < 0.5 ? [side] : []))
}
