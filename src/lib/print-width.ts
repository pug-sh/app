// A script gave these their width on the screen, and gives them no other for a print.
const KEEPS_WIDTH = [
  // A chart: its svg has no viewBox to scale by.
  'svg[width]:not([viewBox])',
  '.maplibregl-map',
  '.react-grid-layout',
  // Anything else that a narrower page has no room for says so itself.
  '[data-keeps-width]',
].join()

// The paper would cut such a part off, so index.css scales the box around it as a whole: the page, or a column of the
// page with a width of its own. For that it needs the box's width on the screen, which is still there when a print
// starts.
export const noteShownWidths = () => {
  for (const box of document.querySelectorAll<HTMLElement>('[data-fits-paper]')) {
    const parts = [...box.querySelectorAll(KEEPS_WIDTH)]
    if (parts.some(part => part.closest('[data-fits-paper]') === box)) {
      box.style.setProperty('--shown-width', `${box.offsetWidth}px`)
    } else {
      box.style.removeProperty('--shown-width')
    }
  }
}
