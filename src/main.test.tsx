import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const initAnalytics = vi.hoisted(() => vi.fn())
vi.mock('./analytics/pug', () => ({ initAnalytics }))
vi.mock('./analytics/chatwoot', () => ({ initChat: () => {} }))
vi.mock('./lib/translated-text', () => ({ tolerateTranslatedText: () => {} }))
vi.mock('./App.tsx', () => ({ default: () => <p>the app</p> }))

const load = () =>
  act(async () => {
    await import('./main')
  })

describe('main', () => {
  beforeEach(() => {
    vi.resetModules()
    initAnalytics.mockReset()
    document.body.innerHTML = '<div id="root"></div>'
    vi.stubEnv('VITE_APP_ORIGIN', window.location.origin)
    vi.stubEnv('VITE_DEMO_ORIGIN', 'https://demo.example.com')
  })
  afterEach(() => {
    delete window.stylesheetReady
    delete window.leaving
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

    await act(async () => arrive())
    expect(screen.getByText('the app')).toBeTruthy()
    expect(initAnalytics).toHaveBeenCalledOnce()
  })

  // It needs no styles, and leaves nothing behind that a reload could cut short.
  it('leaves for the demo without waiting for the stylesheet', async () => {
    window.history.replaceState(null, '', '/demo?utm_source=mail')
    let leaving: boolean | undefined
    const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => void (leaving = window.leaving))
    window.stylesheetReady = new Promise(() => {})
    await load()
    expect(leave).toHaveBeenCalledExactlyOnceWith('https://demo.example.com/?utm_source=mail')
    // Or the reload for the stylesheet would cut it short.
    expect(leaving).toBe(true)
    expect(initAnalytics).toHaveBeenCalledOnce()
    expect(screen.queryByText('the app')).toBeNull()
  })

  it("starts where a Content-Security-Policy refuses index.html's script", async () => {
    await load()
    expect(screen.getByText('the app')).toBeTruthy()
  })
})
