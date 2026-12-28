import { expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/components/{ui,charts}/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

// How many class strings of each file wait for a hover, apart from those that show in the other way as well.
const waitingForHover = (otherWay: RegExp) => {
  const waiting: Record<string, number> = {}
  for (const [path, source] of Object.entries(SOURCES)) {
    const count = (source.match(/(['"`])[^'"`]*\bopacity-0\b[^'"`]*\1/g) ?? []).filter(
      classes => /hover\S*:opacity-100/.test(classes) && !otherWay.test(classes),
    ).length
    if (count > 0) waiting[path] = count
  }
  return waiting
}

// Hints at what a press on the row does.
const ARROWS = {
  '/src/components/timeline-event-item.tsx': 1,
  '/src/pages/routegen/dashboards/list-row.tsx': 1,
  '/src/pages/routegen/events/index.page.tsx': 1,
}

// A touch screen never hovers, so a button that waits for it is there to press and never to see. The rule is for any
// pointer, since `pointer-coarse` asks for the main one only, which on a laptop with a touch screen is its trackpad.
it('shows on a touch screen every button that a mouse finds by hovering', () => {
  expect(Object.keys(SOURCES).length).toBeGreaterThan(200)
  expect(waitingForHover(/any-pointer-coarse:\S*opacity-100/)).toEqual({
    ...ARROWS,
    // A tooltip's trigger, and no tooltip opens on a press.
    '/src/components/event-cards/peek.tsx': 1,
    // The button between two rows of tiles, and the lines beside it. Add tile is always there.
    '/src/pages/routegen/dashboards/grid.tsx': 3,
  })
})

it('shows every one of them as the keyboard reaches it', () => {
  expect(waitingForHover(/focus-(visible|within)\S*:opacity-100/)).toEqual({
    ...ARROWS,
    // The handle a tile is dragged by, which takes no focus.
    '/src/pages/routegen/dashboards/tile-header-edit.tsx': 1,
    // The icon in a button whose text always shows.
    '/src/pages/routegen/settings/project/api-keys.tsx': 1,
  })
})
