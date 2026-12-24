import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fromFontPackage } from '@/test/font-file'

let fontFacesFor: typeof import('./font-faces').fontFacesFor
let loadCanvasFont: typeof import('./font-faces').loadCanvasFont
const asked: string[] = []
let answer: (url: string) => Response

beforeEach(async () => {
  asked.length = 0
  answer = () => new Response(new Blob(['font'], { type: 'font/woff2' }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(url.replace(/^.*\/|-wght-normal\.woff2$/g, ''))
      return answer(url)
    }),
  )
  // The page's own rules, for three of its fonts.
  const style = document.createElement('style')
  style.textContent = ['figtree', 'inter', 'geist-mono'].map(id => fromFontPackage(id, 'index.css')).join('\n')
  document.head.append(style)
  // A file is kept for the next picture, so each test starts without any.
  vi.resetModules()
  ;({ fontFacesFor, loadCanvasFont } = await import('./font-faces'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.head.replaceChildren()
  document.body.replaceChildren()
})

const TEXT = "font-family: 'Figtree Variable', 'Inter Variable', system-ui, sans-serif"
const CODE = "font-family: 'Geist Mono Variable', ui-monospace, monospace"
const drawn = (html: string) => {
  document.body.innerHTML = `<div>${html}</div>`
  return document.body.firstElementChild as Element
}

// The second font stands in for a letter the first one lacks, as it does on the page.
it('takes the file with the text’s letters, from each font it is drawn in', async () => {
  const css = await fontFacesFor(drawn(`<p style="${TEXT}">Visitors</p>`))
  expect(asked.toSorted()).toEqual(['figtree-latin', 'inter-latin'])
  expect(css.match(/@font-face/g)).toHaveLength(2)
  expect(css).toContain(`url("data:font/woff2;base64,${btoa('font')}")`)
  expect(css).not.toContain('.woff2)')
})

it('adds the file of a letter outside it', async () => {
  await fontFacesFor(drawn(`<p style="${TEXT}">₹1,200</p>`))
  expect(asked.toSorted()).toEqual(['figtree-latin', 'figtree-latin-ext', 'inter-latin', 'inter-latin-ext'])
})

it('takes a font for the letters drawn in it, not for the ones beside them', async () => {
  await fontFacesFor(drawn(`<p style="${TEXT}">Visitors <code style="${CODE}">Дом</code></p>`))
  expect(asked.toSorted()).toEqual(['figtree-latin', 'geist-mono-cyrillic', 'inter-latin'])
})

it('takes none for text in the machine’s own fonts, or for no text', async () => {
  expect(await fontFacesFor(drawn('<p style="font-family: system-ui">Visitors</p>'))).toBe('')
  expect(await fontFacesFor(drawn(`<p style="${TEXT}">  \n </p>`))).toBe('')
  expect(asked).toEqual([])
})

// As Chrome prints one of the build's. The test DOM leaves out a range of weights, and without it a bold title would be
// drawn from the regular letters.
it('keeps the rest of the rule, and finds its file from the stylesheet’s own address', async () => {
  const text =
    '@font-face { font-family: "Figtree Variable"; font-style: normal; font-display: swap; font-weight: 300 900; ' +
    'src: url("/assets/figtree-latin-wght-normal-D_ZTVpCC.woff2") format("woff2-variations"); unicode-range: U+0-FF, U+131; }'
  const style = { 'font-family': '"Figtree Variable"', 'unicode-range': 'U+0-FF, U+131' } as Record<string, string>
  const rule = Object.create(CSSFontFaceRule.prototype, {
    cssText: { value: text },
    style: { value: { getPropertyValue: (name: string) => style[name] } },
    parentStyleSheet: { value: { href: 'https://cdn.example/assets/index.css' } },
  })
  vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([{ cssRules: [rule] }] as unknown as StyleSheetList)

  const css = await fontFacesFor(drawn(`<p style="${TEXT}">Visitors</p>`))
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://cdn.example/assets/figtree-latin-wght-normal-D_ZTVpCC.woff2')
  expect(css).toBe(
    text.replace('/assets/figtree-latin-wght-normal-D_ZTVpCC.woff2', `data:font/woff2;base64,${btoa('font')}`),
  )
})

it('reads the page’s stylesheets past one it may not', async () => {
  const [own] = document.styleSheets
  const other = {
    get cssRules() {
      throw new DOMException('Cannot access rules', 'SecurityError')
    },
  }
  vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([other, own] as unknown as StyleSheetList)
  await fontFacesFor(drawn(`<p style="${TEXT}">Visitors</p>`))
  expect(asked).toHaveLength(2)
})

it('asks for a file once, but again after it failed', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  answer = url => (url.includes('figtree') ? new Response(null, { status: 404 }) : new Response(new Blob(['font'])))
  const node = drawn(`<p style="${TEXT}">Visitors</p>`)

  // The picture is drawn without the one that failed.
  expect((await fontFacesFor(node)).match(/font-family: "([^"]+)"/g)).toEqual(['font-family: "Inter Variable"'])
  expect(error).toHaveBeenCalledOnce()
  answer = () => new Response(new Blob(['font']))
  expect((await fontFacesFor(node)).match(/@font-face/g)).toHaveLength(2)
  await fontFacesFor(node)
  expect(asked.toSorted()).toEqual(['figtree-latin', 'figtree-latin', 'inter-latin'])
})

it('gives up on a font whose file never comes, so the card is still drawn', async () => {
  vi.useFakeTimers()
  const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => new Promise(() => {}) } })
  const drawnAfter = vi.fn()
  const waiting = loadCanvasFont('500 13px Rubik', 'Last 7 days').then(drawnAfter)

  await vi.advanceTimersByTimeAsync(9_000)
  expect(drawnAfter).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(drawnAfter).toHaveBeenCalled()
  expect(failed).toHaveBeenCalledOnce()

  await waiting
  Reflect.deleteProperty(document, 'fonts')
  vi.useRealTimers()
})
