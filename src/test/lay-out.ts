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
