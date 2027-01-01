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
