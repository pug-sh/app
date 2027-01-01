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
 * tall. `scrollbar` is how much room its scrollbars take beside it, as on Windows.
 */
export const inScroller = (width: number, height?: number, scrollbar = 0) => {
  let box = width
  const drawn = (element: Element, side: string) =>
    Number(element.querySelector('svg[role="img"]')?.getAttribute(side) ?? 0)
  const heightOf = (element: Element) => height ?? drawn(element, 'height')
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => box + scrollbar)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heightOf(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heightOf(this) + scrollbar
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

/** The sides at which an element fades out. */
export const fadedSides = ({ style }: HTMLElement) =>
  (style.maskImage ?? '')
    .split('linear-gradient(to ')
    .slice(1)
    .flatMap(gradient => {
      const [start, end] = gradient.startsWith('right') ? ['left', 'right'] : ['top', 'bottom']
      return [
        ...(gradient.includes('transparent 0') ? [start] : []),
        ...(/transparent (100%|calc)/.test(gradient) ? [end] : []),
      ]
    })
