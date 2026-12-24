import { expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/components/{ui,charts}/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
// Drawn inside a hover card, which has a ground of its own.
const DRAWINGS = '/src/components/event-cards/hero-views.tsx'
// Settings draws a sample page in a theme that isn't the one on screen.
const SAMPLE = '/src/pages/routegen/settings/theme-large-preview.tsx'

const has = (classes: string, ...names: string[]) => names.every(name => classes.split(/\s+/).includes(name))
const isTile = (classes: string) =>
  has(classes, 'rounded-lg', 'border-border') &&
  !has(classes, 'bg-card') &&
  (has(classes, 'bg-background') || has(classes, 'dark:border-foreground/15'))

// Pug's tiles are an outline, so one that draws its own looks right there and stays an outline in a theme whose tiles
// are cards.
it('is where every tile takes its outline and its ground from', () => {
  expect(Object.keys(SOURCES).length).toBeGreaterThan(200)
  const drawsItsOwn = Object.entries(SOURCES).filter(([, source]) =>
    source.match(/(['"`])[^'"`]*rounded-lg[^'"`]*\1/g)?.some(literal => isTile(literal.slice(1, -1))),
  )
  expect(drawsItsOwn.map(([path]) => path).sort()).toEqual([DRAWINGS, SAMPLE])
})
