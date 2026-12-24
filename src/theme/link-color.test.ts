// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// The button's color is a fill, picked to carry the text on it. As text it's too faint in some themes, Pug's own dark
// included, so colored text takes text-link.
it('no text takes the button’s color', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
    file => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith('components/charts/'),
  )
  const found = files.flatMap(file =>
    readFileSync(`src/${file}`, 'utf8')
      .split('\n')
      .flatMap((line, i) => (/\btext-primary(?!-)/.test(line) ? [`src/${file}:${i + 1}`] : [])),
  )
  expect(found).toEqual([])
})
