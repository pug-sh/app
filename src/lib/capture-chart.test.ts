import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type CapturedChart, captureElementToImage, composeShareCard, ExportRefused } from './capture-chart'

// Chrome drops the canvas origin-clean flag for an <img>-loaded SVG holding a <foreignObject>
// sourced from a blob: URL, so the share card's toBlob() throws SecurityError. happy-dom rasterizes
// nothing, so the taint itself is unobservable here: assert the property that avoids it instead.

const srcs: string[] = []
let createObjectURL: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  srcs.length = 0
  createObjectURL = vi.spyOn(URL, 'createObjectURL')

  // happy-dom never loads an <img>, so onload would never fire and the capture would hang to its
  // 10s timeout. Record the src and resolve on the next tick.
  class StubImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(value: string) {
      srcs.push(value)
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', StubImage)

  // loadFontFaceCss() embeds the woff2 as base64; an unstubbed fetch would reject and log.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const mountNode = () => {
  const node = document.createElement('div')
  node.innerHTML = '<p>tile contents</p>'
  document.body.appendChild(node)
  // happy-dom lays nothing out, and a 0×0 node short-circuits as 'Nothing to capture'.
  node.getBoundingClientRect = () => ({ width: 320, height: 180 }) as DOMRect
  return node
}

test('sources the snapshot SVG from a data: URL, never a blob: URL', async () => {
  await captureElementToImage(mountNode())

  expect(srcs).toHaveLength(1)
  expect(srcs[0].startsWith('data:image/svg+xml')).toBe(true)
  expect(createObjectURL).not.toHaveBeenCalled()
})

test('percent-encodes the markup so a url(#clip) ref cannot truncate the URL', async () => {
  const node = mountNode()
  // The vendored charts emit clip-path="url(#id)"; a raw '#' would end the data: URL at a fragment.
  node.innerHTML = '<svg><rect clip-path="url(#reveal)" /></svg>'

  await captureElementToImage(node)

  expect(srcs[0]).not.toContain('#')
  expect(decodeURIComponent(srcs[0])).toContain('url(#reveal)')
})

test('leaves out the controls print leaves out', async () => {
  const node = mountNode()
  node.innerHTML =
    '<button class="print:hidden" style="left: 1px">Add a note</button><p style="left: 5px">tile contents</p>'

  await captureElementToImage(node)

  const markup = decodeURIComponent(srcs[0])
  // Styled as it was, not as the control that stood before it.
  expect(markup).toMatch(/<p style="left: 5px[^>]*>tile contents/)
  expect(markup).not.toContain('Add a note')
})

test('drops the edge fade of a scroller it opens, and keeps any other', async () => {
  const node = mountNode()
  const fade = 'mask-image: linear-gradient(black, transparent)'
  node.innerHTML = `<div id="scroller" style="overflow-y: auto; ${fade}">long</div><div id="still" style="${fade}">short</div>`
  Object.defineProperties(node.querySelector('#scroller'), {
    scrollHeight: { value: 900 },
    clientHeight: { value: 400 },
  })

  await captureElementToImage(node)

  const markup = decodeURIComponent(srcs[0])
  const styleOf = (id: string) => markup.match(new RegExp(`<div[^>]*id="${id}"[^>]*>`))?.[0]
  expect(styleOf('scroller')).toContain('overflow-y: visible')
  expect(styleOf('scroller')).not.toContain('linear-gradient')
  expect(styleOf('still')).toContain('linear-gradient')
})

test('opens a scroller to its full height, so what follows it moves down, and leaves the page as it was', async () => {
  const node = mountNode()
  const style = 'overflow-y: auto; height: 400px; max-height: 50%;'
  node.innerHTML = `<div id="scroller" style="${style}">long</div><p>caption</p>`
  const scroller = node.querySelector('#scroller')
  Object.defineProperties(scroller, { scrollHeight: { value: 900 }, clientHeight: { value: 400 } })

  await captureElementToImage(node)

  const drawn = decodeURIComponent(srcs[0]).match(/<div[^>]*id="scroller"[^>]*>/)?.[0]
  expect(drawn).toContain(' height: auto')
  expect(drawn).toContain('max-height: none')
  expect(scroller?.getAttribute('style')).toBe(style)
})

// The snapshot is an image, and an image loads nothing by address: a flag or an emoji would be missing from it.
test('takes the images in it along', async () => {
  const icon = vi.fn(async (_url: string) => new Response(new Blob(['<svg/>'], { type: 'image/svg+xml' })))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (url.endsWith('.woff2') ? new Response(new ArrayBuffer(4)) : icon(url))),
  )
  const node = mountNode()
  node.innerHTML =
    '<img src="/twemoji/1f680.svg" loading="lazy"><img src="/twemoji/1f680.svg"><img src="data:image/gif;base64,AA">'

  await captureElementToImage(node)

  const rocket = `data:image/svg+xml;base64,${btoa('<svg/>')}`
  const drawn = [...decodeURIComponent(srcs[0]).matchAll(/<img[^>]*? src="([^"]*)"/g)].map(([, src]) => src)
  expect(drawn).toEqual([rocket, rocket, 'data:image/gif;base64,AA'])
  expect(icon).toHaveBeenCalledOnce()
  // The page keeps its own.
  expect(node.querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f680.svg')
})

test('exports without an image that fails to load', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('.woff2') ? new Response(new ArrayBuffer(4)) : new Response(null, { status: 404 }),
    ),
  )
  const node = mountNode()
  node.innerHTML = '<img src="/gone.svg"><p>tile contents</p>'

  await captureElementToImage(node)

  expect(decodeURIComponent(srcs[0])).toContain('tile contents')
  expect(error).toHaveBeenCalledOnce()
})

// Share shows these and leaves them out of Sentry: the user narrows the range, nothing is broken.
test('refuses a view too detailed to capture as a limit the user can act on', async () => {
  const node = mountNode()
  node.innerHTML = '<i></i>'.repeat(25_001)

  await expect(captureElementToImage(node)).rejects.toBeInstanceOf(ExportRefused)
})

test('refuses a card too large to draw as a limit the user can act on', async () => {
  const card = { width: 20_000, height: 100 } as CapturedChart
  const options = { title: '', meta: '', fontFamily: 'sans-serif', brandPrefix: '', brandText: '', logo: null }

  await expect(composeShareCard({ card, ...options })).rejects.toBeInstanceOf(ExportRefused)
})
