// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COUNTRY_PROPERTY, knownPropertyValues } from './property-values'
import { countryCodeToFlag, TILE_ICON_EMOJIS, twemojiPath, twemojiStem } from './twemoji'
import { TWEMOJI_STEMS } from './twemoji-manifest'

// public/ never enters the module graph, so these checks are all that stands between a stem in the manifest and an
// <img> that 404s behind aria-hidden. Leo (pug-sh/leo) writes both by rules of its own, and its pull request fails here
// if they differ from these.
const twemojiDir = join(process.cwd(), 'public/twemoji')
const manifestText = readFileSync(join(process.cwd(), 'src/lib/twemoji-manifest.txt'), 'utf8')
const manifest = manifestText.split('\n').slice(0, -1)
const svgFiles = readdirSync(twemojiDir, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.svg'))

// Files kept under a second name. Twemoji keeps U+FE0F in the name of every emoji that holds a zero-width joiner, but for
// eye in speech bubble, whose file drops it. The copy lets twemojiStem find that file by the same rule as the rest.
const ALIASES = { '1f441-fe0f-200d-1f5e8-fe0f': '1f441-200d-1f5e8' }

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

const TAG = /<\/?([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g

// An event handler, a style, or a base that points even url(#id) at another file. None draws, whatever its value.
const UNSAFE = /^(on.*|style|xml:base)$/i

const pointsOut = (name: string, value: string) => {
  if (/(^|:)href$/.test(name)) return !value.startsWith('#')
  return /url/i.test(value) && !/^url\(#[\w-]+\)$/.test(value)
}

// What in an SVG might do more than draw. Whatever isn't a tag written as above counts too, so a doctype, a processing
// instruction or an attribute in other quotes can't pass unread. A value may point at something only as url(#id): CSS can
// also name a file in a string, or spell url with an escape or a character reference.
const beyondDrawing = (svg: string) => {
  const found: string[] = []
  const rest = svg.replace(TAG, (_, element, attributes) => {
    if (!DRAWING.has(element)) found.push(`<${element}>`)
    for (const [attribute, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) {
      if (UNSAFE.test(name) || /[\\'&]/.test(value) || pointsOut(name, value)) found.push(attribute)
    }
    return ''
  })
  return rest.trim() ? [...found, rest.trim()] : found
}

describe('the Twemoji manifest', () => {
  // No release so far has had fewer pictures than the one before, so a shorter list has lost some on the way.
  it('never gets shorter', () => {
    expect(manifest.length).toBeGreaterThanOrEqual(4010)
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
    for (const [alias, source] of Object.entries(ALIASES)) {
      const copy = readFileSync(join(twemojiDir, twemojiPath(alias)))
      expect(copy.equals(readFileSync(join(twemojiDir, twemojiPath(source))))).toBe(true)
    }
  })

  // The files are served from the app's own origin, where an SVG opened directly runs as a page. Twemoji draws with
  // shapes alone, so anything else in a release gets a look before it ships.
  it('holds SVGs that only draw', () => {
    const suspects = svgFiles.flatMap(file =>
      beyondDrawing(readFileSync(join(twemojiDir, file), 'utf8')).map(found => `${file}: ${found}`),
    )
    expect(suspects).toEqual([])
  })

  // Every file passes, so only these show that the check above could fail.
  it.each([
    ['a script', '<script>alert(1)</script>'],
    ['an element that loads a file', '<image href="#a"/>'],
    ['an event handler', '<path onclick="alert(1)"/>'],
    ['an attribute in other quotes', "<path onclick='alert(1)'/>"],
    ['a style', '<path style="fill:red"/>'],
    ['another base', '<path xml:base="https://example.com/a.svg"/>'],
    ['a link out of the file', '<linearGradient xlink:href="https://example.com/a.svg#b"/>'],
    ['paint from outside', '<path fill="url(https://example.com/a.svg#b)"/>'],
    ['paint from outside, with a space in its quotes', `<path fill="url(' https://example.com/a.svg#b')"/>`],
    ['paint from outside, behind a CSS escape', '<path fill="u\\72l(https://example.com/a.svg#b)"/>'],
    ['paint from outside, behind a character reference', '<path fill="&#117;rl(https://example.com/a.svg#b)"/>'],
    ['an image without url', `<path mask="image-set('https://example.com/a.png' 1x)"/>`],
    ['a doctype', '<!DOCTYPE svg>'],
    ['a stylesheet', '<?xml-stylesheet href="a.xsl"?>'],
  ])('would find %s', (_, part) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#a)" d="M1 1"/>'
    expect(beyondDrawing(`${svg}</svg>`)).toEqual([])
    expect(beyondDrawing(`${svg}${part}</svg>`)).not.toEqual([])
  })
})
