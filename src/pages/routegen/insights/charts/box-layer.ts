import type { MotionValue } from 'motion/react'
import { useLayoutEffect, useState } from 'react'

// The box under the pointer is drawn over the page, since a dashboard's tile cuts all that is in it. Nothing imports
// this file but the vendored box, by a patch in vite.config.ts.

// Between the box and the edge of what can be seen, in px.
const CLEAR = 4

// The page is the outermost part around a chart that our own analytics leave out, which a box full of customer data has
// to stay in: <main>, or the shell of a shared dashboard. In document order that is the first to hold the chart.
const pageAround = (chart: HTMLElement) =>
  [...document.querySelectorAll<HTMLElement>('[data-pug-no-capture]')].find(part => part.contains(chart))

const px = (value: string) => Number.parseFloat(value) || 0

// Where the chart is now, and as large, since some boxes are as wide as a share of their chart.
const standAt = (chart: HTMLElement, layer: HTMLElement) => {
  const to = chart.getBoundingClientRect()
  const from = layer.getBoundingClientRect()
  Object.assign(layer.style, {
    left: `${px(layer.style.left) + to.left - from.left}px`,
    top: `${px(layer.style.top) + to.top - from.top}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
  })
}

/** What a chart's box is drawn in while it shows: an element of its own on the page, or else the chart. */
export const useBoxLayer = (chart: HTMLElement) => {
  const [layer] = useState(() => {
    if (!pageAround(chart)) return undefined
    const element = document.createElement('div')
    element.className = 'pointer-events-none absolute top-0 left-0 print:hidden'
    return element
  })

  // The box measures itself in a layout effect too, so both of these have to come before it.
  useLayoutEffect(() => {
    if (!layer) return
    pageAround(chart)?.append(layer)
    return () => layer.remove()
  }, [chart, layer])

  // With every render, since a new answer can move the chart while the pointer rests on it.
  useLayoutEffect(() => {
    if (layer) standAt(chart, layer)
  })

  return layer ?? chart
}

// What can be seen of an element's inside: the window, less what each part around it cuts off.
const viewIn = (element: HTMLElement | null) => {
  const view = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  for (let edge = element; edge && edge !== document.body; edge = edge.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(edge)
    const { left, top, right, bottom } = edge.getBoundingClientRect()
    if (/auto|clip|hidden|scroll/.test(overflowX)) {
      view.left = Math.max(view.left, left)
      view.right = Math.min(view.right, right)
    }
    if (/auto|clip|hidden|scroll/.test(overflowY)) {
      view.top = Math.max(view.top, top)
      view.bottom = Math.min(view.bottom, bottom)
    }
  }
  return view
}

// A box glides to its place. Where it is past an edge now, since it has grown there or its chart has moved, it goes back
// at once: on a glide back it would be cut until it arrives.
const keepOnItsWay = (now: MotionValue<number>, keep: (place: number) => number) => {
  const place = now.get()
  if (keep(place) !== place) now.jump(keep(place))
}

/**
 * Keeps a box in view, from where upstream puts it beside its bar or day, all in px from the chart's corner. It takes
 * the other side rather than lie on that day, and where neither side has room, its names are cut before the numbers to
 * the right of them. `now` is where it is drawn until it has glided there.
 */
export const placeBox = (
  box: { flipped: boolean; left: number; top: number; width: number; height: number; x: number; offset: number },
  now: { left: MotionValue<number>; top: MotionValue<number> },
  chart: HTMLElement,
  layer: HTMLElement,
) => {
  const at = chart.getBoundingClientRect()
  const view = viewIn(layer === chart ? chart : layer.parentElement)
  const first = view.left - at.left + CLEAR
  const last = view.right - at.left - CLEAR - box.width
  const highest = view.top - at.top + CLEAR
  const lowest = view.bottom - at.top - CLEAR - box.height
  const keepLeft = (left: number) => Math.min(Math.max(left, first), last)
  const keepTop = (top: number) => Math.max(Math.min(top, lowest), highest)

  keepOnItsWay(now.left, keepLeft)
  keepOnItsWay(now.top, keepTop)

  const beside = box.x + box.offset
  const swaps = box.flipped && box.left < first && beside <= last
  return { flipped: box.flipped && !swaps, left: swaps ? beside : keepLeft(box.left), top: keepTop(box.top) }
}
