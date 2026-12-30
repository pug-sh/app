import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { speak } from './test/speak'

const { initAnalytics, keepTabFresh, loadLanguage } = vi.hoisted(() => ({
  initAnalytics: vi.fn(),
  keepTabFresh: vi.fn(),
  loadLanguage: vi.fn(),
}))
vi.mock('./analytics/pug', () => ({ initAnalytics }))
vi.mock('./analytics/chatwoot', () => ({ initChat: () => {} }))
vi.mock('./lib/fresh-tab', () => ({ keepTabFresh }))
vi.mock('./lib/translated-text', () => ({ tolerateTranslatedText: () => {} }))
vi.mock('./lib/languages', () => ({ loadLanguage }))
vi.mock('./App.tsx', () => ({ default: () => <p>the app</p> }))

const load = () =>
  act(async () => {
    await import('./main')
  })

describe('main', () => {
  beforeEach(() => {
    vi.resetModules()
    initAnalytics.mockReset()
    keepTabFresh.mockReset()
    loadLanguage.mockReset().mockResolvedValue(undefined)
    document.body.innerHTML = '<div id="root"></div>'
    vi.spyOn(window, 'addEventListener')
    vi.stubEnv('VITE_APP_ORIGIN', window.location.origin)
    vi.stubEnv('VITE_DEMO_ORIGIN', 'https://demo.example.com')
  })
  afterEach(() => {
    // The window outlives a startup, and a listener left on it would answer in the next test.
    for (const added of vi.mocked(window.addEventListener).mock.calls) window.removeEventListener(...added)
    delete window.stylesheetReady
    document.body.innerHTML = ''
    window.history.replaceState(null, '', '/')
    vi.unstubAllEnvs()
  })

  // While the stylesheet is missing the page reloads, which would cut short whatever the app had begun.
  it('starts nothing before the stylesheet is here', async () => {
    let arrive = () => {}
    window.stylesheetReady = new Promise(resolve => {
      arrive = resolve
    })
    await load()
    expect(screen.queryByText('the app')).toBeNull()
    expect(initAnalytics).not.toHaveBeenCalled()
    expect(keepTabFresh).not.toHaveBeenCalled()

    await act(async () => arrive())
    expect(screen.getByText('the app')).toBeTruthy()
    expect(initAnalytics).toHaveBeenCalledOnce()
    expect(keepTabFresh).toHaveBeenCalledOnce()
  })

  // index.css scales the page by it, and the first print can come from the browser's own menu.
  it('notes how wide a page with a chart is shown as a print starts', async () => {
    await load()
    document.body.insertAdjacentHTML('beforeend', '<main data-fits-paper><svg width="800" /></main>')
    const page = document.querySelector('main') as HTMLElement
    vi.spyOn(page, 'offsetWidth', 'get').mockReturnValue(1173)
    window.dispatchEvent(new Event('beforeprint'))
    expect(page.style.getPropertyValue('--needed-width')).toBe('1173px')
  })

  it('draws nothing in English while another language is on its way', async () => {
    let arrive = () => {}
    loadLanguage.mockReturnValue(
      new Promise<void>(resolve => {
        arrive = resolve
      }),
    )
    await load()
    expect(screen.queryByText('the app')).toBeNull()

    await act(async () => arrive())
    expect(screen.getByText('the app')).toBeTruthy()
  })

  // Where the language's file didn't load, and where a Content-Security-Policy refuses index.html's script.
  it.each([
    ['ru', 'en'],
    ['en', 'ru'],
  ] as const)('corrects a page that says it is in %s and opens in %s', async (said, language) => {
    loadLanguage.mockImplementation(async () => speak(language))
    document.documentElement.lang = said
    await load()
    expect(document.documentElement.lang).toBe(language)
  })

  // It needs no styles, and leaves nothing behind that a reload could cut short.
  it('leaves for the demo without waiting for the stylesheet', async () => {
    window.history.replaceState(null, '', '/demo?utm_source=mail')
    const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    window.stylesheetReady = new Promise(() => {})
    await load()
    expect(leave).toHaveBeenCalledExactlyOnceWith('https://demo.example.com/?utm_source=mail')
    expect(initAnalytics).toHaveBeenCalledOnce()
    expect(screen.queryByText('the app')).toBeNull()
  })

  it("starts where a Content-Security-Policy refuses index.html's script", async () => {
    await load()
    expect(screen.getByText('the app')).toBeTruthy()
  })
})
