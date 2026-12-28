// A script gave these their width on the screen, and gives them no other for a print.
const KEEPS_WIDTH = [
  // A chart: its svg has no viewBox to scale by.
  'svg[width]:not([viewBox])',
  '.maplibregl-map',
  '.react-grid-layout',
  // Anything else that a narrower page has no room for says so itself.
  '[data-keeps-width]',
].join()

// A table is laid out anew for the paper, so it needs no more than its columns do. It has its own width back before
// anything is drawn.
const leastWidth = (table: HTMLElement) => {
  const { width } = table.style
  table.style.width = 'min-content'
  const least = table.offsetWidth
  table.style.width = width
  return least
}

const neededWidth = (box: HTMLElement) => {
  const parts = [...box.querySelectorAll(KEEPS_WIDTH)]
  if (parts.some(part => part.closest('[data-fits-paper]') === box)) return box.offsetWidth

  const table = box.querySelector('table')
  return table?.parentElement === box ? leastWidth(table) : 0
}

// The paper would cut off what it has no room for, so index.css scales the box around that as a whole: the page, a
// column of the page with a width of its own, or a wide table's own box. For that it needs the width that the box
// takes, which can still be measured as a print starts. At 0 nothing is scaled.
export const noteNeededWidths = () => {
  for (const box of document.querySelectorAll<HTMLElement>('[data-fits-paper]')) {
    box.style.setProperty('--needed-width', `${neededWidth(box)}px`)
  }

  // Nobody can scroll to a table's last columns on paper. A line over it says when they are missing, which index.css
  // works out from the width that the table needs.
  for (const box of document.querySelectorAll<HTMLElement>('[data-keeps-width]')) {
    const table = box.querySelector('table')
    if (table) box.style.setProperty('--table-width', `${leastWidth(table)}px`)
  }
}
