import type { SyntheticEvent } from 'react'

// What a child of a chart's plot needs for the parts of it that go in a portal, over the chart.

// React bubbles a portal's events up the component tree, so a pointer on one would otherwise reach the chart's own
// handlers: moving its crosshair, or starting a drag selection. This ends it there for React, which asks before each
// component. stopPropagation would end it for the document too, where a chip's card hears the pointer on its way to it.
const keepFromChart = (e: SyntheticEvent) => {
  e.isPropagationStopped = () => true
}
// A mouseup still reaches it, or a drag that ends here would never end for the chart.
export const ISOLATED = {
  onMouseDown: keepFromChart,
  onMouseMove: keepFromChart,
  onTouchStart: keepFromChart,
  onTouchMove: keepFromChart,
  onTouchEnd: keepFromChart,
}

// The other way round, for the mouse events the child makes up for the chart: a card would take them for the pointer's.
export const keepFromDocument = (e: SyntheticEvent) => {
  if (e.target === e.currentTarget) e.nativeEvent.stopPropagation()
}

// Tells the chart that the pointer is no longer on its plot, which ends its hover, or a drag. It doesn't hear of one
// that goes on to a portal.
export const leavePlot = (child: SVGGElement | null) =>
  child?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: child.ownerSVGElement }))
