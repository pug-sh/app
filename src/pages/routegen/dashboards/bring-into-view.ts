export const bringIntoView = (element: Element, block: ScrollLogicalPosition) => {
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  element.scrollIntoView({ block, behavior: lessMotion ? 'instant' : 'smooth' })
}
