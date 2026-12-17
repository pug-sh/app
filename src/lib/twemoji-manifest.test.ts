// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TWEMOJI_ALIASES } from '../../scripts/sync-twemoji'
import { COUNTRY_PROPERTY, knownPropertyValues } from './property-values'
import { countryCodeToFlag, TILE_ICON_EMOJIS, twemojiPath, twemojiStem } from './twemoji'
import { TWEMOJI_STEMS } from './twemoji-manifest'

// public/ never enters the module graph, so these checks are all that stands between a stem in the manifest and an
// <img> that 404s behind aria-hidden. bun run sync:twemoji writes both.
const twemojiDir = join(process.cwd(), 'public/twemoji')
const manifestText = readFileSync(join(process.cwd(), 'src/lib/twemoji-manifest.txt'), 'utf8')
const manifest = manifestText.split('\n').slice(0, -1)
const svgFiles = readdirSync(twemojiDir, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.svg'))

// Elements that draw and nothing else: none runs a script or loads anything from elsewhere.
const DRAWING = new Set([
  'svg',
  'g',
  'defs',
  'clipPath',
  'mask',
  'path',
  'circle',
  'ellipse',
  'rect',
  'polygon',
  'polyline',
  'line',
  'linearGradient',
  'radialGradient',
  'stop',
])

describe('the Twemoji manifest', () => {
  // The hash pins the release: a sync that writes anything else, a new release included, fails here until the pin
  // moves with it.
  it('matches the release the sync pins', () => {
    expect(createHash('sha256').update(manifestText).digest('hex')).toBe(
      '710a493ad8aa428dbf580cf29d3ac8d611dd7b42b80f5160a0a16563f20a6722',
    )
    expect(manifest).toHaveLength(4010)
  })

  it('reaches the app whole', () => {
    expect([...TWEMOJI_STEMS]).toEqual(manifest)
  })

  it('has a file for every stem, where twemojiSrc looks for it', () => {
    expect(manifest.filter(stem => !existsSync(join(twemojiDir, twemojiPath(stem))))).toEqual([])
  })

  it('lists every file, each at its own path', () => {
    const stems = new Set(manifest)
    const strays = svgFiles.filter(file => {
      const stem = file.slice(file.lastIndexOf('/') + 1, -'.svg'.length)
      return !stems.has(stem) || twemojiPath(stem) !== file
    })
    expect(strays).toEqual([])
  })

  it('draws every tile icon and every country flag', () => {
    const stems = new Set(manifest)
    const countryFlags = knownPropertyValues(COUNTRY_PROPERTY).map(countryCodeToFlag)
    const missing = [...TILE_ICON_EMOJIS, ...countryFlags].map(twemojiStem).filter(stem => !stems.has(stem))
    expect(missing).toEqual([])
  })

  it('copies each alias byte for byte', () => {
    for (const [alias, source] of Object.entries(TWEMOJI_ALIASES)) {
      const copy = readFileSync(join(twemojiDir, twemojiPath(alias)))
      expect(copy.equals(readFileSync(join(twemojiDir, twemojiPath(source))))).toBe(true)
    }
  })

  // The files are served from the app's own origin, where an SVG opened directly runs as a page. Twemoji draws with
  // shapes alone, so anything else in a release gets a look before it ships.
  it('holds SVGs that only draw', () => {
    const suspect = svgFiles.filter(file => {
      const text = readFileSync(join(twemojiDir, file), 'utf8')
      const elements = [...text.matchAll(/<([A-Za-z][\w:-]*)/g)].map(([, name]) => name)
      return (
        elements.some(name => !DRAWING.has(name)) ||
        /\son[a-z]+\s*=|javascript:|href\s*=\s*["']?[^"'#]|url\(\s*["']?[^"'#\s]/i.test(text)
      )
    })
    expect(suspect).toEqual([])
  })
})
